import type { EntityGraph, FactSource, Route } from "@psq/schema";

/**
 * Follow a C# method through the calls it makes, and say which entities the
 * methods it reaches mention.
 *
 * Pure and deterministic, like everything in this package. It reads only
 * `graph.calls`, `graph.entityRefs` and `graph.unresolvedCalls`; a graph from a
 * provider that wrote none of them yields a flow of just the start method.
 *
 * ## Identity
 *
 * A node is `type` + method NAME. psq does no overload resolution, so every
 * overload is one node — the same key `EntityRef` joins on. `file` narrows only
 * the START (two same-named types in different files); every node reached after
 * that is keyed by name alone.
 *
 * ## Order
 *
 * Breadth-first. Within a method, edges are taken in call-site order, then by
 * target. A method reachable several ways is reported once, at its shallowest
 * depth, with the first path that reached it. `nodes[0]` is the start.
 */

export interface FlowStart {
  type: string;
  method: string;
  /** Narrows the START node only. */
  file?: string;
  /** Declaration line of the start, used when no call names it. */
  line?: number;
}

export interface FlowNode {
  type: string;
  method: string;
  /** Declaring file (the first overload's, or the start's). "" when nothing names one. */
  file: string;
  line: number;
  /** Calls from the start; 0 for the start itself. */
  depth: number;
  /** `Type.method` labels from the start to this node, both included. */
  path: string[];
  /**
   * True when the path to this node crosses an edge the extractor marked
   * ambiguous: an interface with several implementers, any of which may run.
   */
  ambiguous: boolean;
  /** Distinct entity names this method itself mentions, sorted. */
  entities: string[];
  /** Calls in this method no rule could resolve (`EntityGraph.unresolvedCalls`). */
  unresolvedCalls: number;
}

export interface Flow {
  start: FlowStart;
  maxDepth: number;
  nodes: FlowNode[];
  /** Union of every node's entities, sorted. */
  entities: string[];
  /**
   * True when `maxDepth` stopped the walk with at least one method still
   * unreached. A flow that ran out of calls on its own is not truncated.
   */
  truncated: boolean;
}

export const DEFAULT_FLOW_DEPTH = 4;

/** The most flow nodes a view lists; the rest are counted, not shown. Shared by the flow tool and journeys. */
export const FLOW_NODE_CAP = 200;

/** `Route.handler.method` of an inline handler (the Express reader's spelling). */
export const INLINE_METHOD = "<inline>";

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

const nodeKey = (type: string, method: string): string => `${type}\u0000${method}`;
const label = (type: string, method: string): string => `${type}.${method}`;

export function flowFor(
  graph: EntityGraph,
  start: FlowStart,
  opts?: { maxDepth?: number },
): Flow {
  const maxDepth = Math.max(0, Math.floor(opts?.maxDepth ?? DEFAULT_FLOW_DEPTH));
  const calls = graph.calls ?? [];

  const out = new Map<string, typeof calls>();
  for (const c of calls) {
    const k = nodeKey(c.from.type, c.from.method);
    const list = out.get(k);
    if (list) list.push(c);
    else out.set(k, [c]);
  }
  for (const list of out.values()) {
    list.sort(
      (a, b) =>
        a.line - b.line ||
        cmp(a.to.type, b.to.type) ||
        cmp(a.to.method, b.to.method) ||
        cmp(a.to.file, b.to.file) ||
        a.to.line - b.to.line,
    );
  }

  const entitiesOf = (type: string, method: string, file?: string): string[] => {
    const names = new Set<string>();
    for (const r of graph.entityRefs) {
      if (r.type === type && r.method === method && (file === undefined || r.file === file)) {
        names.add(r.entity);
      }
    }
    return [...names].sort(cmp);
  };
  const unresolvedOf = (type: string, method: string): number => {
    let n = 0;
    for (const u of graph.unresolvedCalls ?? []) if (u.type === type && u.method === method) n += u.count;
    return n;
  };

  // Where the start is declared: an edge out of it, else what the caller said.
  const startEdges = (out.get(nodeKey(start.type, start.method)) ?? []).filter(
    (c) => start.file === undefined || c.from.file === start.file,
  );
  const startFrom = startEdges[0]?.from;
  const startNode: FlowNode = {
    type: start.type,
    method: start.method,
    file: start.file ?? startFrom?.file ?? "",
    line: start.line ?? startFrom?.line ?? 0,
    depth: 0,
    path: [label(start.type, start.method)],
    ambiguous: false,
    entities: entitiesOf(start.type, start.method, start.file),
    unresolvedCalls: unresolvedOf(start.type, start.method),
  };

  const nodes: FlowNode[] = [startNode];
  const seen = new Set<string>([nodeKey(start.type, start.method)]);
  let truncated = false;

  for (let head = 0; head < nodes.length; head++) {
    const node = nodes[head]!;
    const edges = head === 0 ? startEdges : (out.get(nodeKey(node.type, node.method)) ?? []);
    for (const c of edges) {
      const k = nodeKey(c.to.type, c.to.method);
      if (seen.has(k)) continue;
      if (node.depth >= maxDepth) {
        truncated = true;
        continue;
      }
      seen.add(k);
      nodes.push({
        type: c.to.type,
        method: c.to.method,
        file: c.to.file,
        line: c.to.line,
        depth: node.depth + 1,
        path: [...node.path, label(c.to.type, c.to.method)],
        ambiguous: node.ambiguous || c.ambiguous === true,
        entities: entitiesOf(c.to.type, c.to.method),
        unresolvedCalls: unresolvedOf(c.to.type, c.to.method),
      });
    }
  }

  const union = new Set<string>();
  for (const n of nodes) for (const e of n.entities) union.add(e);

  return { start, maxDepth, nodes, entities: [...union].sort(cmp), truncated };
}

/**
 * The flow of a route: `flowFor` from `route.handler`. Null when the route has
 * no handler (the Express reader sets none), because there is nothing to
 * start from and an empty flow would read as "touches nothing".
 */
export function routeFlow(
  graph: EntityGraph,
  route: Pick<Route, "handler">,
  opts?: { maxDepth?: number },
): Flow | null {
  const h = route.handler;
  if (!h) return null;
  return flowFor(graph, { type: h.type, method: h.method, file: h.file, line: h.line }, opts);
}

/** A place in the repo: repo-relative file and 1-based line. */
export interface Position {
  file: string;
  line: number;
}

/**
 * The call site of the edge that first reached `node`, from its parent on
 * `node.path`: the smallest line (then file) among the graph's calls from the
 * parent to `node`, with that edge's provenance. Null for the start node, and
 * for a node no call edge names (cannot happen for a node `flowFor` reached).
 */
export function callSite(g: EntityGraph, node: FlowNode): (Position & { source: FactSource }) | null {
  if (node.path.length < 2) return null;
  const parent = node.path[node.path.length - 2]!;
  const me = node.path[node.path.length - 1]!;
  let best: (Position & { source: FactSource }) | null = null;
  for (const c of g.calls ?? []) {
    if (`${c.from.type}.${c.from.method}` !== parent || `${c.to.type}.${c.to.method}` !== me) continue;
    if (!best || c.line < best.line || (c.line === best.line && cmp(c.from.file, best.file) < 0)) {
      best = { file: c.from.file, line: c.line, source: c.source };
    }
  }
  return best;
}

/**
 * Where `node`'s method mentions `entity`: the smallest `(file, line)` among
 * the `EntityRef`s on `(node.type, node.method)` naming it. The join is
 * `flowFor`'s own (`entitiesOf`): the file narrows the START node only, and
 * only when the flow's start named one. Null when no ref matches (never for an
 * entity listed in `node.entities`).
 */
export function entityMentionCite(
  g: EntityGraph,
  flow: Pick<Flow, "start">,
  node: Pick<FlowNode, "type" | "method" | "depth">,
  entity: string,
): (Position & { source: FactSource }) | null {
  const file = node.depth === 0 ? flow.start.file : undefined;
  let best: (Position & { source: FactSource }) | null = null;
  for (const r of g.entityRefs) {
    if (r.entity !== entity || r.type !== node.type || r.method !== node.method) continue;
    if (file !== undefined && r.file !== file) continue;
    if (!best || cmp(r.file, best.file) < 0 || (r.file === best.file && r.line < best.line)) {
      best = { file: r.file, line: r.line, source: r.source };
    }
  }
  return best;
}

/** An entity a flow reaches: shallowest depth, preferring a path with no ambiguous edge. */
export interface Reached {
  entity: string;
  depth: number;
  via: string;
  ambiguous: boolean;
}

export function reachedEntities(f: Flow): Reached[] {
  const best = new Map<string, Reached>();
  for (const n of f.nodes) {
    for (const entity of n.entities) {
      const cur = best.get(entity);
      // Nodes are in breadth-first order, so the first sighting is the shallowest;
      // only a clean path may displace an ambiguous one.
      if (!cur || (cur.ambiguous && !n.ambiguous)) {
        best.set(entity, { entity, depth: n.depth, via: `${n.type}.${n.method}`, ambiguous: n.ambiguous });
      }
    }
  }
  return [...best.values()].sort((a, b) => a.depth - b.depth || cmp(a.entity, b.entity));
}
