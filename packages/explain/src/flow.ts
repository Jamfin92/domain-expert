import { flowFor, routeFlow, DEFAULT_FLOW_DEPTH } from "@psq/graph";
import type { Flow } from "@psq/graph";
import type { EntityGraph, Route } from "@psq/schema";
import { cmp } from "./common.js";

/** Moved from `apps/mcp/src/flow.ts`, which re-exports them: this file is the single definition. */

export const rawRoute = (r: Pick<Route, "method" | "path">): string => `${r.method} ${r.path}`;

export type FlowTarget =
  | { ok: true; flow: Flow; route: Route | null }
  | { ok: false; error: string };

export function findFlow(
  g: EntityGraph,
  args: { route?: string; handler?: { type: string; method: string }; maxDepth?: number },
): FlowTarget {
  const opts = { maxDepth: args.maxDepth ?? DEFAULT_FLOW_DEPTH };
  if ((args.route === undefined) === (args.handler === undefined)) {
    return { ok: false, error: "Pass exactly one of `route` (\"GET /path\" or just the path) or `handler` ({type, method})." };
  }
  if (args.route !== undefined) {
    const want = args.route.trim();
    const hits = g.routes.filter((r) => rawRoute(r) === want || r.path === want);
    if (hits.length === 0) return { ok: false, error: `No route "${want}". Use the routes tool to list them.` };
    if (hits.length > 1) {
      return { ok: false, error: `"${want}" matches ${hits.length} routes (${hits.map(rawRoute).join(", ")}); pass "METHOD path".` };
    }
    const route = hits[0]!;
    const flow = routeFlow(g, route, opts);
    if (!flow) return { ok: false, error: `Route "${rawRoute(route)}" has no handler psq could name, so there is nothing to follow.` };
    return { ok: true, flow, route };
  }
  const { type, method } = args.handler!;
  const routes = g.routes.filter((r) => r.handler?.type === type && r.handler.method === method);
  const files = new Set<string>(routes.map((r) => r.handler!.file));
  if (files.size === 0) {
    for (const c of g.calls ?? []) if (c.from.type === type && c.from.method === method) files.add(c.from.file);
  }
  if (files.size === 0) {
    for (const r of g.entityRefs) if (r.type === type && r.method === method) files.add(r.file);
  }
  if (files.size === 0) return { ok: false, error: `No method ${type}.${method} is known to the graph (no route handler, call or entity mention).` };
  if (files.size > 1) {
    return { ok: false, error: `${type}.${method} is declared in ${files.size} files (${[...files].sort(cmp).join(", ")}); pass \`route\` instead.` };
  }
  const file = [...files][0]!;
  const h = routes.find((r) => r.handler!.file === file)?.handler;
  const flow = flowFor(g, { type, method, file, ...(h ? { line: h.line } : {}) }, opts);
  return { ok: true, flow, route: routes[0] ?? null };
}
