import { areasFor, journeysOf, DEFAULT_FLOW_DEPTH, type Journey, type Position } from "@psq/graph";
import type { EntityGraph } from "@psq/schema";
import { INSTRUCTION, provenanceLine } from "./provenance.js";
import { findFlow } from "./flow.js";
import { LIMITS, blindSpots, cap, cite, headLabel, type RenderIdentity } from "./common.js";

/**
 * The walkthrough: journeys (`journeysOf`) rendered as markdown. Every fact
 * line cites a `file:line` from the graph; inference is marked `(inferred)`;
 * every cut list says how much it dropped. Nothing is summarised by a model.
 *
 * Journeys are computed once per call and rendered at shrinking scales until
 * the text fits `WALKTHROUGH_BUDGET`; if the smallest scale is still over, the
 * areas (or, for one area, the journeys) shown are cut further, so the budget
 * always holds. The header, "How to read this" and "What psq cannot see" are
 * never cut.
 */

export const WALKTHROUGH_BUDGET = 20_000;
/**
 * (journeyCapScale, detailScale) pairs, tried in this order; the first render
 * that fits wins. The per-area journey cap shrinks more slowly than the
 * per-journey caller/hop/entity caps, so a real repo keeps more journeys.
 */
const SCALE_PAIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 1], [1, 0.5], [0.5, 0.5], [0.5, 0.25], [0.25, 0.25], [0.25, 0.2], [0.2, 0.2], [0.2, 0.1], [0.1, 0.1],
];

const LIMIT = {
  journeysPerArea: 12, callers: 6, hops: 15, entities: 10, trail: 20, flowPointers: 10, areaKeys: 10,
} as const;
type Limits = Record<keyof typeof LIMIT, number>;

/** The fixed lines of "How to read this". Exported so tests can tell them from fact lines. */
export const HOW_TO_READ = [
  "- A journey is one route followed from the client code psq saw calling it, through its handler and the " +
    "methods psq resolved from that handler, to the entities those methods mention.",
  "- `(inferred)` marks a link psq inferred (matched by name, path or reference walk); the repo never states it. " +
    "`(declared)` marks one the code states. `(inferred component)` marks a component whose `source` is " +
    "inferred.",
  '- "touches" means the code mentions the entity by name, not that it reads or writes it.',
  `- Limit: ${LIMITS.walkthrough.text}`,
] as const;

export interface WalkthroughArgs {
  area?: string;
  maxDepth?: number;
}

interface Ctx {
  name: string;
  snapshot: string;
  g: EntityGraph;
  all: Journey[];
  journeys: Journey[];
  area: string | undefined;
  maxDepth: number;
  hasClient: boolean;
  /** Routes per raw `METHOD path`, counted once over the whole graph. */
  rawCount: Map<string, number>;
}

const at = (p: Position): string => cite(p.file, p.line);
const useFlow = (ctx: Ctx, j: Journey): string => {
  const p = flowPtr(ctx, j);
  return p.startsWith("flow cannot") ? p : `use ${p}`;
};
const rawOf = (j: Journey): string => `${j.route.method} ${j.route.path}`;

/**
 * What to point at to follow a journey with the `flow` tool. An unshared
 * `METHOD path` keeps the route pointer. When two routes share the string the
 * route form is ambiguous, so use the handler form if `flow` accepts it (it
 * does when `Type.method` is declared in exactly one file); otherwise say so.
 */
function flowPtr(ctx: Ctx, j: Journey): string {
  const raw = rawOf(j);
  const n = ctx.rawCount.get(raw) ?? 1;
  if (n <= 1) return `flow {"route":"${raw}"}`;
  if (!j.handler.inline && findFlow(ctx.g, { handler: { type: j.handler.type, method: j.handler.method } }).ok) {
    return `flow {"handler":{"type":"${j.handler.type}","method":"${j.handler.method}"}}`;
  }
  return `flow cannot pick this route: ${n} routes share "${raw}"`;
}

/** What the renderer reads: the graph, the display name and the snapshot it was read from. No Workspace. */
export interface WalkthroughInput {
  graph: EntityGraph;
  name: string;
  identity: RenderIdentity;
}

export function renderWalkthrough(input: WalkthroughInput, args: WalkthroughArgs = {}): string {
  const g = input.graph;
  const maxDepth = args.maxDepth ?? DEFAULT_FLOW_DEPTH;
  if (args.area !== undefined) {
    const keys = areasFor(g).areas.map((a) => a.key);
    if (!keys.includes(args.area)) {
      throw new Error(
        `No area "${args.area}". Areas: ${keys.join(", ") || "(none: psq placed no route in an area)"}.`,
      );
    }
  }
  const all = journeysOf(g, { maxDepth });
  const id = input.identity;
  const ctx: Ctx = {
    name: input.name,
    snapshot: `> snapshot: ${headLabel(id.repoHead)} · extractor ${id.extractorVersion} · graph ${id.graphDigest}`,
    g,
    all,
    journeys: args.area === undefined ? all : all.filter((j) => j.area === args.area),
    area: args.area,
    maxDepth,
    hasClient: g.clientCalls.length > 0 || g.components.length > 0,
    rawCount: g.routes.reduce((m, r) => m.set(`${r.method} ${r.path}`, (m.get(`${r.method} ${r.path}`) ?? 0) + 1), new Map<string, number>()),
  };

  let out = "";
  for (const [journeyScale, detailScale] of SCALE_PAIRS) {
    out = renderAt(ctx, journeyScale, detailScale, undefined);
    if (out.length <= WALKTHROUGH_BUDGET) return out;
  }
  // Still over at the smallest scale: cut the areas shown (whole repo) or the
  // journeys shown (one area) to the most that fit.
  const units = ctx.area === undefined ? new Set(ctx.journeys.map((j) => j.area)).size : ctx.journeys.length;
  let lo = 0;
  let hi = units;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (renderAt(ctx, 0.1, 0.1, mid).length <= WALKTHROUGH_BUDGET) lo = mid;
    else hi = mid - 1;
  }
  return renderAt(ctx, 0.1, 0.1, lo);
}

function renderAt(ctx: Ctx, journeyScale: number, detailScale: number, hardCap: number | undefined): string {
  const L = Object.fromEntries(
    Object.entries(LIMIT).map(([k, v]) => [
      k,
      Math.max(1, Math.floor(v * (k === "journeysPerArea" ? journeyScale : detailScale))),
    ]),
  ) as Limits;
  const { g } = ctx;
  const out: string[] = [];

  // 1. Header: said once for the whole repo.
  out.push(
    `# Walkthrough: ${ctx.name}${ctx.area === undefined ? "" : ` — area \`${ctx.area}\``}`,
    "",
    ctx.snapshot,
    "",
    `> ${INSTRUCTION}`,
    "",
  );
  if (journeyScale < 1 || detailScale < 1) {
    out.push(
      `> Lists are cut (journeys per area to ${Math.round(journeyScale * 100)}%, callers, hops and entities per ` +
        `journey to ${Math.round(detailScale * 100)}% of their usual length) to keep this walkthrough under ` +
        `${WALKTHROUGH_BUDGET} characters; every cut says how much it dropped.`,
      "",
    );
  }
  const handled = g.routes.filter((r) => r.handler).length;
  const matched = g.clientCalls.filter((c) => c.matches !== null).length;
  const areaCount = new Set(ctx.all.map((j) => j.area)).size;
  out.push(
    `Provider \`${g.provider}\`: ${g.routes.length} routes (${handled} with a handler), ` +
      `${ctx.all.length} journeys in ${areaCount} areas, ${g.clientCalls.length} client calls ` +
      `(${matched} matched to a route), ${g.components.length} components, ${g.entities.length} entities, ` +
      `${g.entityRefs.length} entity refs; calls followed to depth ${ctx.maxDepth}.` +
      (ctx.area === undefined ? "" : ` Area \`${ctx.area}\`: ${ctx.journeys.length} journeys.`),
    provenanceLine(g),
  );
  const stack = stackLine(g);
  if (stack) out.push(stack);
  if (g.entities.length === 0) {
    out.push(`no entities psq can see (${g.coverage?.entities.reason ?? "no reason recorded"})`);
  }
  if (!ctx.hasClient) out.push("no client code read");
  if (g.routes.length === 0) out.push("no routes read");
  out.push("");

  // 2. How to read this: fixed.
  out.push("## How to read this", "", ...HOW_TO_READ, "");

  // 3. Journeys by area.
  out.push("## Journeys by area", "");
  if (ctx.journeys.length === 0) {
    out.push(
      ctx.area !== undefined
        ? "- no journeys in this area: none of its routes has a handler psq could name"
        : g.routes.length === 0
          ? "- no journeys: psq read no routes"
          : "- no journeys: no route has a handler psq could name",
    );
    out.push("");
  }
  const groups = new Map<string, Journey[]>();
  for (const j of ctx.journeys) groups.set(j.area, [...(groups.get(j.area) ?? []), j]);
  const areaKeys = [...groups.keys()];
  const areaCap = ctx.area === undefined && hardCap !== undefined ? hardCap : areaKeys.length;
  for (const key of areaKeys.slice(0, areaCap)) {
    const js = groups.get(key)!;
    out.push(`### \`${key}\` (${js.length} journey${js.length === 1 ? "" : "s"})`, "");
    // One area: every journey, cut only when the budget forces it.
    const perArea = ctx.area === undefined ? L.journeysPerArea : (hardCap ?? js.length);
    const shown = cap(js, perArea);
    for (const j of shown.items) out.push(...journeyLines(ctx, j, L));
    if (shown.omitted > 0) {
      if (ctx.area === undefined) {
        out.push(`- … ${shown.omitted} more journeys not shown in this area (use walkthrough {"area":"${key}"})`);
      } else {
        const ptr = cap(js.slice(shown.items.length), L.flowPointers);
        out.push(
          `- … ${shown.omitted} more journeys not shown: ${ptr.items.map((x) => flowPtr(ctx, x)).join(", ")}` +
            (ptr.omitted > 0 ? `, … and ${ptr.omitted} more` : ""),
        );
      }
    }
    out.push("");
  }
  if (areaCap < areaKeys.length) {
    const rest = areaKeys.slice(areaCap);
    const names = cap(rest, L.areaKeys);
    const n = rest.reduce((s, k) => s + groups.get(k)!.length, 0);
    out.push(
      `- … ${rest.length} more areas (${n} journeys) not shown (use walkthrough {"area":"<key>"} with one of: ` +
        `${names.items.join(", ")}${names.omitted > 0 ? `, … and ${names.omitted} more` : ""})`,
      "",
    );
  }

  // 4. Where the trail stops: each item once, whole repo.
  out.push("## Where the trail stops", "");
  const noHandler = g.routes.filter((r) => !r.handler);
  const unmatched = g.clientCalls.filter((c) => c.matches === null);
  // A call both unmatched and unattributed is listed once, under unmatched.
  const unattributed = g.clientCalls.filter((c) => c.components.length === 0 && c.matches !== null);
  const list = (title: string, items: string[]): void => {
    out.push(`- ${title}: ${items.length}`);
    const c = cap(items, L.trail);
    for (const x of c.items) out.push(`  - ${x}`);
    if (c.omitted > 0) out.push(`  - … ${c.omitted} more not shown`);
  };
  list(
    "routes with no handler psq could name",
    noHandler.map((r) => `\`${r.method} ${r.path}\` at ${cite(r.file, r.line)}`),
  );
  list(
    "client calls that match no route psq read (unmatched)",
    unmatched.map(
      (c) =>
        `\`${c.method} ${c.path}\` at ${cite(c.file, c.line)}` +
        (c.components.length === 0 ? " (also attributed to no component)" : ""),
    ),
  );
  list(
    "matched client calls attributed to no component (unattributed)",
    unattributed.map((c) => `\`${c.method} ${c.path}\` at ${cite(c.file, c.line)}`),
  );
  out.push("");

  // 5. What psq cannot see: never cut.
  out.push("## What psq cannot see", "");
  const blind = blindSpots(g);
  if (blind.length === 0) out.push("- no stop condition from psq's table applies to this graph");
  for (const b of blind) out.push(`- ${b}`);
  out.push("", `> ${INSTRUCTION}`, "");
  return out.join("\n");
}

function journeyLines(ctx: Ctx, j: Journey, L: Limits): string[] {
  const out: string[] = [];
  out.push(`- \`${j.route.method} ${j.route.path}\` — route at ${at(j.route)} (${j.route.source})`);

  if (j.callers.length === 0) {
    // Backend-only repos say "no client code read" once in the header instead.
    if (ctx.hasClient) out.push("  - called from: no client call matched");
  } else {
    const cs = cap(j.callers, L.callers);
    for (const c of cs.items) {
      out.push(
        "  - called from: " +
          (c.component
            ? `${c.component.name}${c.component.source === "inferred" ? " (inferred component)" : ""} at ${at(c.component)}, call at ${at(c.call)} — attributed (${c.componentsSource}), `
            : `no owning component, call at ${at(c.call)} — `) +
          `matched (${c.matchSource})`,
      );
    }
    if (cs.omitted > 0) {
      out.push(
        `  - … ${cs.omitted} more callers not shown (use client_calls; their \`matches\` is "${j.route.method} ${j.route.path}")`,
      );
    }
  }

  if (j.handler.inline) {
    out.push(`  - handler: inline handler at ${at(j.handler)} (psq does not follow calls inside it)`);
  } else {
    out.push(`  - handler: ${j.handler.type}.${j.handler.method} at ${at(j.handler)}`);
    if (ctx.g.calls === undefined) out.push("  - calls: not read (this graph carries no call edges)");
    else if (j.hops.length === 0 && j.omittedNodes === 0) out.push("  - calls: none psq resolved");
    else {
      out.push("  - calls:");
      const hs = cap(j.hops, L.hops);
      for (const h of hs.items) {
        out.push(
          `    - ${h.depth} · ${h.type}.${h.method} (${at(h.at)})` +
            (h.calledAt ? ` · called at ${at(h.calledAt)}` : "") +
            (h.calledSource === "inferred" ? " (inferred)" : "") +
            (h.ambiguous ? " (ambiguous)" : ""),
        );
      }
      if (hs.omitted > 0) out.push(`    - … ${hs.omitted} more hops not shown (${useFlow(ctx, j)})`);
      if (j.omittedNodes > 0) out.push(`    - … ${j.omittedNodes} more walked methods not listed (the flow view lists at most 200)`);
    }
    if (j.unresolvedCalls > 0) out.push(`  - unresolved calls: ${j.unresolvedCalls}`);
    if (j.truncatedByDepth) out.push(`  - walk cut at depth ${ctx.maxDepth}`);
  }

  if (j.entities.length === 0) out.push("  - touches: none psq can see");
  else {
    out.push("  - touches:");
    const es = cap(j.entities, L.entities);
    for (const e of es.items) {
      out.push(
        `    - ${e.name} · depth ${e.depth} via ${e.via}` +
          (e.mention ? ` · mentioned at ${at(e.mention)}${e.mention.source === "inferred" ? " (inferred)" : ""}` : "") +
          (e.ambiguous ? " (ambiguous)" : ""),
      );
    }
    if (es.omitted > 0) out.push(`    - … ${es.omitted} more entities not shown (${useFlow(ctx, j)})`);
  }
  return out;
}

/** One line from `serviceProfile`, each item with its stored evidence (not always a file:line). */
function stackLine(g: EntityGraph): string | null {
  const p = g.serviceProfile;
  if (!p) return null;
  const item = (name: string, source: string, evidence: string): string => `${name} (${source}; evidence: ${evidence})`;
  const parts = [
    p.languages.length ? `languages ${p.languages.map((x) => item(x.name, x.source, x.evidence)).join(", ")}` : "",
    p.frameworks.length ? `frameworks ${p.frameworks.map((x) => item(x.name, x.source, x.evidence)).join(", ")}` : "",
    p.kinds.length ? `kinds ${p.kinds.map((x) => item(x.kind, x.source, x.evidence)).join(", ")}` : "",
    p.databases.length ? `databases ${p.databases.map((x) => item(`${x.name} [${x.engine}]`, x.source, x.evidence)).join(", ")}` : "",
  ].filter(Boolean);
  return parts.length ? `Stack: ${parts.join("; ")}.` : null;
}
