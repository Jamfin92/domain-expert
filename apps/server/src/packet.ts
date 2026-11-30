import { EXTRACTOR_VERSION, byCode, drift, recordsOf } from "@psq/extract";
import { areasFor, routeFlow, searchEntities } from "@psq/graph";
import type { EntityGraph } from "@psq/schema";
import type { OpenRepo } from "./workspace.js";

/**
 * Bounded, provenance-stamped Task Grounding Packet for HTTP callers (M5).
 *
 * Every fact comes strictly from `EntityGraph` (Rule 2), every `inferred`
 * relation or mirror stays explicitly hedged (Rule 4), and coverage blind
 * spots are surfaced loudly rather than omitted (Rule 3).
 *
 * Deliberately excludes absolute host paths (`repo.path`) from `markdown` so
 * worker agents running inside isolated git worktrees never attempt to read
 * the main checkout outside their sandbox.
 */

export const DEFAULT_PACKET_MAX_CHARS = 6_000;
const MIN_PACKET_MAX_CHARS = 600;
const MAX_PACKET_MAX_CHARS = 20_000;

export interface TaskPacketDrift {
  shape: string;
  entity: string;
  file: string;
  entityOnly: string[];
  shapeOnly: string[];
  inferred: boolean;
}

export interface TaskPacketFlow {
  method: string;
  path: string;
  cite: string;
  entities: string[];
  unresolvedCalls: number;
}

export interface TaskPacket {
  repoId: string;
  repoName: string;
  query: string | null;
  snapshot: {
    extractorVersion: number;
    graphDigest: string;
    provider: string;
    openedAt: string;
  };
  counts: {
    entities: number;
    relations: number;
    routes: number;
    clientCalls: number;
    shapes: number;
    driftedShapes: number;
    warnings: number;
  };
  matchedEntities: string[];
  matchedRoutes: string[];
  flows: TaskPacketFlow[];
  driftedShapes: TaskPacketDrift[];
  warningsByCode: Record<string, number>;
  blindSpots: string[];
  truncated: boolean;
  markdown: string;
}

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "into", "when", "where",
  "fix", "add", "update", "remove", "check", "make", "task", "bug", "error",
  "route", "table", "model", "file", "code", "test", "tests", "drift", "schema",
]);

function queryTokens(query: string | null): string[] {
  if (!query) return [];
  const raw = query
    .toLowerCase()
    .split(/[^a-z0-9_/-]+/g)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3 && !STOP_WORDS.has(t));
  return [...new Set(raw)].slice(0, 12);
}

function cite(file: string, line?: number): string {
  return typeof line === "number" && line > 0 ? `${file}:${line}` : file;
}

function collectDrifts(graph: EntityGraph): TaskPacketDrift[] {
  const entities = new Map(graph.entities.map((e) => [e.name, e]));
  const out: TaskPacketDrift[] = [];
  for (const shape of graph.shapes) {
    if (!shape.mirrors) continue;
    const entity = entities.get(shape.mirrors);
    if (!entity) continue;
    const d = drift(entity, shape);
    if (d.entityOnly.length === 0 && d.shapeOnly.length === 0) continue;
    out.push({
      shape: shape.name,
      entity: entity.name,
      file: shape.file,
      entityOnly: d.entityOnly,
      shapeOnly: d.shapeOnly,
      inferred: shape.mirrorSource === "inferred",
    });
  }
  return out.sort((a, b) => a.entity.localeCompare(b.entity) || a.shape.localeCompare(b.shape));
}

function collectBlindSpots(graph: EntityGraph): string[] {
  const out: string[] = [];
  if (!graph.coverage) return out;
  for (const [facet, info] of Object.entries(graph.coverage)) {
    if (!info || info.status === "complete") continue;
    out.push(`${facet}: ${info.status}${info.reason ? ` (${info.reason})` : ""}`);
  }
  return out.sort();
}

export function buildTaskPacket(
  repo: OpenRepo,
  repoName: string,
  opts: { query?: string; maxChars?: number } = {},
): TaskPacket {
  const graph = repo.graph;
  const query = opts.query?.trim() ? opts.query.trim() : null;
  const maxChars = Math.min(
    MAX_PACKET_MAX_CHARS,
    Math.max(MIN_PACKET_MAX_CHARS, Math.floor(opts.maxChars ?? DEFAULT_PACKET_MAX_CHARS)),
  );
  const tokens = queryTokens(query);

  // 1. Match entities relevant to query (fall back to highest-degree entities)
  const matchedEntitySet = new Set<string>();
  for (const tok of tokens) {
    for (const hit of searchEntities(graph, tok)) {
      matchedEntitySet.add(hit.name);
    }
  }
  const degree = new Map<string, number>();
  for (const r of graph.relations) {
    degree.set(r.principal, (degree.get(r.principal) ?? 0) + 1);
    degree.set(r.dependent, (degree.get(r.dependent) ?? 0) + 1);
  }
  const sortedEntities = [...graph.entities].sort((a, b) => {
    const aHit = matchedEntitySet.has(a.name) ? 1 : 0;
    const bHit = matchedEntitySet.has(b.name) ? 1 : 0;
    if (aHit !== bHit) return bHit - aHit;
    const degDiff = (degree.get(b.name) ?? 0) - (degree.get(a.name) ?? 0);
    return degDiff !== 0 ? degDiff : a.name.localeCompare(b.name);
  });
  const selectedEntities = sortedEntities.slice(0, 10);
  const matchedEntities = [...matchedEntitySet].sort();

  // 2. Match routes & compute compact call-following flows
  const matchedRoutesList = graph.routes.filter((r) => {
    if (tokens.length === 0) return false;
    const hay = `${r.method} ${r.path} ${r.handler?.type ?? ""} ${r.handler?.method ?? ""} ${r.file}`.toLowerCase();
    return tokens.some((t) => hay.includes(t));
  });
  const candidateRoutes = (matchedRoutesList.length > 0 ? matchedRoutesList : graph.routes).slice(0, 8);
  const flows: TaskPacketFlow[] = [];
  for (const r of candidateRoutes) {
    const walk = routeFlow(graph, r, { maxDepth: 3 });
    if (!walk) continue;
    const unresolvedCalls = walk.nodes.reduce((sum, n) => sum + n.unresolvedCalls, 0);
    flows.push({
      method: r.method,
      path: r.path,
      cite: cite(r.file, r.line),
      entities: [...new Set(walk.entities)].sort(),
      unresolvedCalls,
    });
  }

  // 3. Shape drift, warnings, areas, blind spots
  const driftedShapes = collectDrifts(graph);
  const warningsByCode: Record<string, number> = {};
  for (const row of byCode(recordsOf(graph) ?? [])) {
    warningsByCode[row.code] = row.count;
  }
  const blindSpots = collectBlindSpots(graph);
  const areas = areasFor(graph).areas.slice(0, 8);

  // 4. Render compact grounded markdown
  const lines: string[] = [
    `### Grounding Packet: ${repoName}`,
    `> snapshot: extractor v${EXTRACTOR_VERSION} · graph ${repo.sourceFingerprint.slice(0, 12)} · provider \`${graph.provider}\``,
    `> Rule: cite graph facts (\`file:line\`); treat \`inferred\` links as unverified conventions; say when psq cannot see a path.`,
    "",
  ];

  const profile = graph.serviceProfile;
  if (profile) {
    const langs = profile.languages.map((x) => x.name).join(", ") || "unknown";
    const fws = profile.frameworks.map((x) => x.name).join(", ") || "none";
    const kinds = profile.kinds.map((x) => x.kind).join(", ") || "unknown";
    lines.push(`- **Stack:** ${langs} | frameworks: ${fws} | kinds: ${kinds}`);
  }
  lines.push(
    `- **Counts:** ${graph.entities.length} entities, ${graph.relations.length} relations, ${graph.routes.length} routes, ${graph.clientCalls.length} client calls, ${driftedShapes.length} drifted shapes, ${graph.warnings.length} warnings`,
  );

  if (areas.length > 0) {
    lines.push(
      `- **Feature areas:** ${areas.map((a) => `\`${a.label}\` (${a.routes.length}r/${a.entities.length}e)`).join(", ")}`,
    );
  }

  if (selectedEntities.length > 0) {
    lines.push("", `#### ${matchedEntities.length > 0 ? "Matched & Core Entities" : "Core Entities"}`);
    for (const e of selectedEntities) {
      const pks = e.properties.filter((p) => p.isPrimaryKey).map((p) => p.name);
      const rels = graph.relations
        .filter((r) => r.dependent === e.name)
        .map((r) => `${r.principal}${r.source === "inferred" ? " (inferred)" : ""}`);
      lines.push(
        `- **${e.name}** (\`${e.tableName}\`, ${cite(e.file)}): ${e.properties.length} cols` +
          (pks.length > 0 ? `, PK \`${pks.join(",")}\`` : "") +
          (rels.length > 0 ? `, refs ${[...new Set(rels)].sort().join(", ")}` : ""),
      );
    }
  }

  if (flows.length > 0) {
    lines.push("", `#### ${matchedRoutesList.length > 0 ? "Matched Routes & Flows" : "Sample Routes & Flows"}`);
    for (const f of flows) {
      const ent = f.entities.length > 0 ? ` -> entities: ${f.entities.slice(0, 6).join(", ")}` : "";
      const unres = f.unresolvedCalls > 0 ? ` (${f.unresolvedCalls} unresolved calls)` : "";
      lines.push(`- \`${f.method} ${f.path}\` (${f.cite})${ent}${unres}`);
    }
  }

  if (driftedShapes.length > 0) {
    lines.push("", "#### Shape / Table Drift");
    for (const d of driftedShapes.slice(0, 8)) {
      const parts: string[] = [];
      if (d.entityOnly.length > 0) parts.push(`table-only: ${d.entityOnly.slice(0, 4).join(", ")}`);
      if (d.shapeOnly.length > 0) parts.push(`shape-only: ${d.shapeOnly.slice(0, 4).join(", ")}`);
      lines.push(
        `- **${d.shape}** vs **${d.entity}** (${d.file}): ${parts.join("; ")}${d.inferred ? " [inferred pairing]" : ""}`,
      );
    }
  }

  const warningEntries = Object.entries(warningsByCode).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  if (warningEntries.length > 0 || blindSpots.length > 0) {
    lines.push("", "#### Warnings & Blind Spots");
    if (warningEntries.length > 0) {
      lines.push(`- **Warnings by code:** ${warningEntries.map(([code, n]) => `\`${code}\`=${n}`).join(", ")}`);
    }
    for (const spot of blindSpots.slice(0, 6)) {
      lines.push(`- **Blind spot:** ${spot}`);
    }
  }

  let markdown = lines.join("\n");
  let truncated = false;
  if (markdown.length > maxChars) {
    const suffix = "\n… (truncated to grounding budget; query psq MCP tools for full detail)";
    markdown = `${markdown.slice(0, Math.max(0, maxChars - suffix.length))}${suffix}`;
    truncated = true;
  }

  return {
    repoId: repo.id,
    repoName,
    query,
    snapshot: {
      extractorVersion: EXTRACTOR_VERSION,
      graphDigest: repo.sourceFingerprint,
      provider: graph.provider,
      openedAt: repo.openedAt,
    },
    counts: {
      entities: graph.entities.length,
      relations: graph.relations.length,
      routes: graph.routes.length,
      clientCalls: graph.clientCalls.length,
      shapes: graph.shapes.length,
      driftedShapes: driftedShapes.length,
      warnings: graph.warnings.length,
    },
    matchedEntities,
    matchedRoutes: matchedRoutesList.map((r) => `${r.method} ${r.path}`),
    flows,
    driftedShapes,
    warningsByCode,
    blindSpots,
    truncated,
    markdown,
  };
}
