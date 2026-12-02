import type { EntityGraph, FactSource } from "@psq/schema";
import { areaOfRoute, areasFor, callersOf } from "./areas.js";
import {
  callSite, entityMentionCite, reachedEntities, routeFlow, DEFAULT_FLOW_DEPTH, FLOW_NODE_CAP, INLINE_METHOD,
  type Position,
} from "./flow.js";

/**
 * Journeys: one per route with a handler, joining the client code that calls
 * the route, the handler, the methods psq resolved from it, and the entities
 * those methods mention. Every link is a join over facts the graph already
 * holds (`areasFor`, `callersOf`, `flowFor`, `callSite`,
 * `entityMentionCite`); nothing here re-parses source or guesses.
 *
 * Every place is a `{ file, line }` pair, never a formatted string, so each
 * caller formats it its own way.
 *
 * Pure and deterministic. The order is total: area key; journeys with at
 * least one caller first; more entities first; then path, method, route file
 * and route line, all by code unit.
 */

export interface JourneyCaller {
  /** The component the call attributes to; null for a call attributed to none. */
  component: { key: string; name: string; file: string; line: number; source: FactSource } | null;
  /** The client call site. */
  call: Position & { method: string; path: string };
  /** Provenance of the call → route match (always `inferred` today). */
  matchSource: FactSource;
  /** Provenance of the call → component attribution; null when `component` is. */
  componentsSource: FactSource | null;
}

export interface JourneyHop {
  type: string;
  method: string;
  /** Calls from the handler (1 = called by the handler). */
  depth: number;
  /** Where the method is declared. */
  at: Position;
  /** The call site of the edge that reached this hop (`callSite`). */
  calledAt: Position | null;
  calledSource: FactSource | null;
  ambiguous: boolean;
}

export interface JourneyEntity {
  name: string;
  /** `reachedEntities`' depth: it prefers a clean path over a shallower ambiguous one. */
  depth: number;
  /** `Type.method` of the node that mentions it. */
  via: string;
  ambiguous: boolean;
  /** Where `via` mentions it (`entityMentionCite`), with that mention's provenance. */
  mention: (Position & { source: FactSource }) | null;
}

export interface Journey {
  area: string;
  route: Position & { method: string; path: string; source: FactSource };
  handler: Position & { type: string; method: string; inline: boolean };
  callers: JourneyCaller[];
  /** Methods reached from the handler, in walk order (breadth-first); the handler itself is not a hop. */
  hops: JourneyHop[];
  entities: JourneyEntity[];
  /** Calls no rule resolved, summed over every walked method including the handler. */
  unresolvedCalls: number;
  /** `maxDepth` stopped the walk with a method still unreached. */
  truncatedByDepth: boolean;
  /** Walked methods beyond `FLOW_NODE_CAP` that `hops` does not list. */
  omittedNodes: number;
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function journeysOf(g: EntityGraph, opts?: { maxDepth?: number }): Journey[] {
  const maxDepth = opts?.maxDepth ?? DEFAULT_FLOW_DEPTH;
  const callers = callersOf(g);
  // Areas from `areasFor` (uncapped); each route is placed by `areaOfRoute`
  // on the Route object, so a "METHOD path" shared by two routes cannot put
  // one route in two areas.
  const byRaw = new Map<string, EntityGraph["routes"]>();
  for (const r of g.routes) {
    const raw = `${r.method} ${r.path}`;
    byRaw.set(raw, [...(byRaw.get(raw) ?? []), r]);
  }
  const placed: Array<{ area: string; r: EntityGraph["routes"][number] }> = [];
  for (const a of areasFor(g).areas) {
    for (const raw of a.routes) {
      for (const r of byRaw.get(raw) ?? []) {
        if (r.handler && areaOfRoute(r)?.key === a.key) placed.push({ area: a.key, r });
      }
    }
  }
  const components = new Map(g.components.map((c) => [c.key, c]));
  const out: Journey[] = [];

  for (const { area, r } of placed) {
    const h = r.handler!;

    const flow = routeFlow(g, r, { maxDepth })!;
    const walked = flow.nodes.slice(1);
    const shown = walked.slice(0, FLOW_NODE_CAP - 1);

    const journeyCallers: JourneyCaller[] = [];
    for (const c of callers.get(`${r.method} ${r.path}`) ?? []) {
      const call = { file: c.file, line: c.line, method: c.method, path: c.path };
      const matchSource = c.matchSource!;
      if (c.components.length === 0) {
        journeyCallers.push({ component: null, call, matchSource, componentsSource: null });
        continue;
      }
      for (const key of c.components) {
        const comp = components.get(key);
        journeyCallers.push({
          component: comp
            ? { key, name: comp.name, file: comp.file, line: comp.line, source: comp.source }
            : null,
          call,
          matchSource,
          componentsSource: c.componentsSource,
        });
      }
    }

    const entities: JourneyEntity[] = reachedEntities(flow).map((e) => {
      const node = flow.nodes.find((n) => `${n.type}.${n.method}` === e.via)!;
      return {
        name: e.entity,
        depth: e.depth,
        via: e.via,
        ambiguous: e.ambiguous,
        mention: entityMentionCite(g, flow, node, e.entity),
      };
    });

    out.push({
      area,
      route: { method: r.method, path: r.path, source: r.source, file: r.file, line: r.line },
      handler: { type: h.type, method: h.method, file: h.file, line: h.line, inline: h.method === INLINE_METHOD },
      callers: journeyCallers,
      hops: shown.map((n) => {
        const site = callSite(g, n);
        return {
          type: n.type,
          method: n.method,
          depth: n.depth,
          at: { file: n.file, line: n.line },
          calledAt: site ? { file: site.file, line: site.line } : null,
          calledSource: site?.source ?? null,
          ambiguous: n.ambiguous,
        };
      }),
      entities,
      unresolvedCalls: flow.nodes.reduce((n, x) => n + x.unresolvedCalls, 0),
      truncatedByDepth: flow.truncated,
      omittedNodes: walked.length - shown.length,
    });
  }

  return out.sort(
    (a, b) =>
      cmp(a.area, b.area) ||
      Number(b.callers.length > 0) - Number(a.callers.length > 0) ||
      b.entities.length - a.entities.length ||
      cmp(a.route.path, b.route.path) ||
      cmp(a.route.method, b.route.method) ||
      cmp(a.route.file, b.route.file) ||
      a.route.line - b.route.line,
  );
}
