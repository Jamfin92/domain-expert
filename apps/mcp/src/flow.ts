import { areasFor, callSite, reachedEntities, FLOW_NODE_CAP, INLINE_METHOD } from "@psq/graph";
import type { Flow } from "@psq/graph";
import { rawRoute } from "@psq/explain";
import type { EntityGraph } from "@psq/schema";
import { cap, cite } from "./common.js";

// Moved to `@psq/graph` so the flow tool and journeys read one implementation.
export { reachedEntities, type Reached } from "@psq/graph";
// Moved to `@psq/explain` (the single definition) so the CLI renders the same walkthrough.
export { rawRoute, findFlow, type FlowTarget } from "@psq/explain";

/**
 * Views over the graph's flow and areas, shared by the tools and the brief so
 * the two cannot disagree. Pure: nothing here reads source or guesses.
 */

export const FLOW_CAP = { nodes: FLOW_NODE_CAP, areas: 40, routesPerArea: 15, entitiesPerArea: 30, edges: 60, evidence: 5, unassigned: 30 } as const;

export const INLINE = INLINE_METHOD;

export const unresolvedTotal = (g: EntityGraph): number =>
  (g.unresolvedCalls ?? []).reduce((n, u) => n + u.count, 0);

export function flowView(g: EntityGraph, f: Flow, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const shown = cap(f.nodes, FLOW_CAP.nodes);
  const inline = f.start.method === INLINE;
  return {
    ...extra,
    start: { type: f.start.type, method: f.start.method, cite: cite(f.nodes[0]!.file, f.nodes[0]!.line) },
    maxDepth: f.maxDepth,
    truncated: f.truncated || shown.omitted > 0,
    truncatedByDepth: f.truncated,
    omittedNodes: shown.omitted,
    entities: f.entities,
    reached: reachedEntities(f),
    unresolvedCalls: f.nodes.reduce((n, x) => n + x.unresolvedCalls, 0),
    hops: shown.items.map((n) => {
      const site = callSite(g, n);
      return {
        depth: n.depth,
        method: `${n.type}.${n.method}`,
        cite: cite(n.file, n.line),
        calledAt: site ? cite(site.file, site.line) : null,
        calledSource: site?.source ?? null,
        path: n.path,
        ambiguous: n.ambiguous,
        entities: n.entities,
        unresolvedCalls: n.unresolvedCalls,
      };
    }),
    notes: [
      ...(inline
        ? ["Inline handler: psq reads no calls inside it, so the flow is only what it mentions by name."]
        : g.calls === undefined
          ? ["This graph carries no call edges: only entities mentioned in the handler body are shown."]
          : []),
      "Calls are resolved syntactically (DI fields typed by repo interfaces, this/static calls); " +
        "unresolved calls are counted, not followed. Overloads are not distinguished. " +
        "`ambiguous` marks a path through an interface with several implementers: any of them may run.",
      "`calledSource` is the provenance of the edge that reached a hop: `declared` = the call site names this " +
        "method (including an interface member); `inferred` = an implementer reached by interface dispatch.",
    ],
  };
}

// ---------------------------------------------------------------------------

/** Cite for the `Type.method` of a route handler, when some route names it. */
function handlerCite(g: EntityGraph, label: string): string | null {
  const r = g.routes.find((x) => x.handler && `${x.handler.type}.${x.handler.method}` === label);
  return r?.handler ? cite(r.handler.file, r.handler.line) : null;
}

function evidenceCite(g: EntityGraph, kind: string, ev: string): { text: string; cites: string[] } {
  const [left, right] = ev.split(" -> ") as [string, string];
  if (kind === "touches-entity") {
    const c = handlerCite(g, left);
    return { text: ev, cites: c ? [c] : [] };
  }
  const comp = g.components.find((x) => x.key === left);
  const route = g.routes.find((x) => rawRoute(x) === right);
  return {
    text: ev,
    cites: [comp ? cite(comp.file, comp.line) : null, route ? cite(route.file, route.line) : null].filter(
      (x): x is string => x !== null,
    ),
  };
}

export function areasView(g: EntityGraph): Record<string, unknown> {
  const res = areasFor(g);
  const areas = cap(res.areas, FLOW_CAP.areas);
  const edges = cap(res.edges, FLOW_CAP.edges);
  const omitted = { areas: areas.omitted, routes: 0, entities: 0, edges: edges.omitted, evidence: 0, unassigned: 0 };
  const un = (xs: string[]): string[] => {
    const c = cap(xs, FLOW_CAP.unassigned);
    omitted.unassigned += c.omitted;
    return c.items;
  };
  const areaOut = areas.items.map((a) => {
    const routes = cap(a.routes, FLOW_CAP.routesPerArea);
    const ents = cap(a.entities, FLOW_CAP.entitiesPerArea);
    omitted.routes += routes.omitted;
    omitted.entities += ents.omitted;
    return {
      key: a.key,
      label: a.label,
      basis: a.basis,
      routeCount: a.routes.length,
      routes: routes.items,
      handlers: a.handlers.length,
      components: a.components,
      entities: ents.items,
      entityCount: a.entities.length,
      sharedEntities: a.sharedEntities,
    };
  });
  const edgeOut = edges.items.map((e) => {
    const ev = cap(e.evidence, FLOW_CAP.evidence);
    omitted.evidence += ev.omitted;
    return {
      kind: e.kind,
      from: e.from,
      to: e.to,
      evidenceCount: e.evidence.length,
      evidence: ev.items.map((x) => evidenceCite(g, e.kind, x)),
    };
  });
  return {
    areas: areaOut,
    edges: edgeOut,
    unassigned: {
      routes: un(res.unassigned.routes),
      components: un(res.unassigned.components),
      entities: un(res.unassigned.entities),
      counts: {
        routes: res.unassigned.routes.length,
        components: res.unassigned.components.length,
        entities: res.unassigned.entities.length,
      },
    },
    truncated: Object.values(omitted).some((n) => n > 0),
    omitted,
    notes: [
      "An area's entities are those its route handlers mention directly by name; calls into services are " +
        "not followed here (use the flow tool per route).",
      "Areas come from the first path segment that is not api/version/parameter; edges are " +
        "`calls-route` (a component calls a route in another area) and `touches-entity` (a handler " +
        "mentions an entity owned by another area).",
    ],
  };
}
