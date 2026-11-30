import { createHash } from "node:crypto";
import { drift } from "@psq/extract";
import { areasFor } from "@psq/graph";
import type { EntityGraph } from "@psq/schema";
import type { StudyCard } from "@psq/srs";
import type {
  AreaGuide,
  CardGloss,
  EntityGuide,
  ExecutiveBrief,
  RepoGuideCache,
} from "./types.js";

/**
 * Zero-config deterministic baseline for `@psq/interpret` (M4).
 *
 * Produces clean, human-readable, verified prose directly from `EntityGraph`
 * and `StudyCard[]` with zero LLM calls:
 *  - Every citation comes strictly from `graph`.
 *  - Every `inferred` relation/mirror is explicitly hedged (Rule 4).
 *  - Coverage gaps and warnings are surfaced loudly as blind spots.
 */

export function hashFacts(input: unknown): string {
  return createHash("sha256").update(JSON.stringify(input)).digest("hex").slice(0, 16);
}

function uniqueSorted(items: Iterable<string>): string[] {
  return [...new Set([...items].filter((x) => x.trim() !== ""))].sort();
}

export function buildDeterministicGuide(params: {
  repoId: string;
  repoName: string;
  graphDigest: string;
  graph: EntityGraph;
  cards: readonly StudyCard[];
  nowIso?: string;
}): RepoGuideCache {
  const { repoId, repoName, graphDigest, graph, cards } = params;
  const nowIso = params.nowIso ?? new Date().toISOString();
  const areasRes = areasFor(graph);
  const entityMap = new Map(graph.entities.map((e) => [e.name, e]));

  // Drift index per entity
  const driftByEntity = new Map<string, Array<{ shapeName: string; file: string; entityOnly: string[]; shapeOnly: string[]; inferred: boolean }>>();
  for (const shape of graph.shapes) {
    if (!shape.mirrors) continue;
    const entity = entityMap.get(shape.mirrors);
    if (!entity) continue;
    const d = drift(entity, shape);
    if (d.entityOnly.length === 0 && d.shapeOnly.length === 0) continue;
    const list = driftByEntity.get(entity.name) ?? [];
    list.push({
      shapeName: shape.name,
      file: shape.file,
      entityOnly: d.entityOnly,
      shapeOnly: d.shapeOnly,
      inferred: shape.mirrorSource === "inferred",
    });
    driftByEntity.set(entity.name, list);
  }

  // 1. Entity guides
  const entities: Record<string, EntityGuide> = {};
  for (const entity of [...graph.entities].sort((a, b) => a.name.localeCompare(b.name))) {
    const outgoing = graph.relations.filter((r) => r.dependent === entity.name);
    const incoming = graph.relations.filter((r) => r.principal === entity.name);
    const hasInferredRel = [...outgoing, ...incoming].some((r) => r.source === "inferred");
    const entityDrifts = driftByEntity.get(entity.name) ?? [];
    const hasInferredDrift = entityDrifts.some((d) => d.inferred);
    const hasInferred = hasInferredRel || hasInferredDrift;

    const pks = entity.properties.filter((p) => p.isPrimaryKey).map((p) => p.name);
    const requiredCount = entity.properties.filter((p) => !p.nullable && !p.isPrimaryKey).length;
    const role =
      `${entity.name} maps to table ${entity.tableName} with ${entity.properties.length} ` +
      `column${entity.properties.length === 1 ? "" : "s"}` +
      (pks.length > 0 ? ` (key: ${pks.join(", ")})` : "") +
      (requiredCount > 0 ? ` and ${requiredCount} required field${requiredCount === 1 ? "" : "s"}` : "") +
      `.`;

    const relParts: string[] = [];
    if (outgoing.length > 0) {
      const targets = outgoing.map((r) => `${r.principal}${r.source === "inferred" ? " (inferred)" : ""}`);
      relParts.push(`References ${uniqueSorted(targets).join(", ")}.`);
    }
    if (incoming.length > 0) {
      const sources = incoming.map((r) => `${r.dependent}${r.source === "inferred" ? " (inferred)" : ""}`);
      relParts.push(`Referenced by ${uniqueSorted(sources).join(", ")}.`);
    }
    if (hasInferredRel) {
      relParts.push("Links marked inferred are matched by naming convention and may not be enforced constraints.");
    }
    const relationships =
      relParts.length > 0 ? relParts.join(" ") : "No foreign-key relations extracted for this entity.";

    let driftNote: string | null = null;
    if (entityDrifts.length > 0) {
      const first = entityDrifts[0]!;
      const parts: string[] = [];
      if (first.entityOnly.length > 0) parts.push(`table-only: ${first.entityOnly.slice(0, 4).join(", ")}`);
      if (first.shapeOnly.length > 0) parts.push(`shape-only: ${first.shapeOnly.slice(0, 4).join(", ")}`);
      driftNote =
        `Shape ${first.shapeName} differs from ${entity.name} (${parts.join("; ")}).` +
        (first.inferred ? " Pairing is inferred by name." : "");
    }

    const citations = uniqueSorted([
      entity.file,
      ...entityDrifts.map((d) => d.file),
    ]);

    const factHash = hashFacts({
      name: entity.name,
      tableName: entity.tableName,
      props: entity.properties.map((p) => [p.name, p.type, p.isPrimaryKey, p.nullable]),
      outgoing: outgoing.map((r) => [r.principal, r.source, r.required]),
      incoming: incoming.map((r) => [r.dependent, r.source, r.required]),
      drift: entityDrifts,
    });

    entities[entity.name] = {
      name: entity.name,
      tableName: entity.tableName,
      role,
      relationships,
      driftNote,
      citations,
      hasInferred,
      tier: "deterministic",
      verified: true,
      factHash,
    };
  }

  // 2. Area guides
  const areas: AreaGuide[] = areasRes.areas.map((area) => {
    const cites = new Set<string>();
    for (const h of area.handlers) cites.add(h.file);
    for (const eName of area.entities) {
      const e = entityMap.get(eName);
      if (e) cites.add(e.file);
    }
    const sharedText =
      area.sharedEntities.length > 0
        ? ` Shares ${area.sharedEntities.join(", ")} with other areas.`
        : "";
    const overview =
      `${area.label} exposes ${area.routes.length} route${area.routes.length === 1 ? "" : "s"}` +
      (area.entities.length > 0 ? ` touching ${area.entities.join(", ")}` : "") +
      (area.components.length > 0 ? ` and ${area.components.length} UI component${area.components.length === 1 ? "" : "s"}` : "") +
      `.${sharedText}`;

    return {
      key: area.key,
      label: area.label,
      overview,
      entities: [...area.entities],
      routes: [...area.routes],
      components: [...area.components],
      citations: uniqueSorted(cites),
      tier: "deterministic",
      verified: true,
      factHash: hashFacts({
        key: area.key,
        routes: area.routes,
        entities: area.entities,
        components: area.components,
        shared: area.sharedEntities,
      }),
    };
  });

  // 3. Card companion glosses (Rule 1: never touches grading or canonical answer)
  const cardGlosses: Record<string, CardGloss> = {};
  for (const card of cards) {
    const subjEntities = card.subjects.map((s) => entityMap.get(s)).filter((e): e is NonNullable<typeof e> => Boolean(e));
    const hasInferred =
      card.rationale.toLowerCase().includes("inferred") ||
      subjEntities.some((e) =>
        graph.relations.some(
          (r) => (r.dependent === e.name || r.principal === e.name) && r.source === "inferred",
        ),
      );

    let whyItMatters: string;
    if (card.section === "entity") {
      whyItMatters =
        `Anchors how ${card.subjects.join(", ") || "this entity"} stores and links records in ${graph.provider}. ` +
        (hasInferred
          ? "Check whether inferred links are enforced in code rather than database constraints."
          : "Knowing this rule prevents invalid writes and broken joins.");
    } else if (card.section === "ds") {
      whyItMatters =
        `Clarifies the declared data contract for ${card.subjects.join(", ") || "this type"} so API payloads and table columns stay aligned.`;
    } else {
      whyItMatters =
        `Connects the client call in ${card.subjects.join(", ") || "the UI"} to its backend route so endpoint changes do not break callers.`;
    }

    const citations = uniqueSorted([
      ...(card.citation ? [card.citation] : []),
      ...subjEntities.map((e) => e.file),
    ]);

    cardGlosses[card.id] = {
      cardId: card.id,
      factHash: card.factHash,
      whyItMatters,
      mnemonic: null,
      citations,
      hasInferred,
      tier: "deterministic",
      verified: true,
    };
  }

  // 4. Executive Brief
  const hotspots: string[] = [];
  for (const [eName, list] of driftByEntity.entries()) {
    for (const d of list) {
      hotspots.push(
        `Drift between ${eName} and ${d.shapeName} (${d.entityOnly.length} table-only, ${d.shapeOnly.length} shape-only).`,
      );
    }
  }
  const degree = new Map<string, number>();
  for (const r of graph.relations) {
    degree.set(r.principal, (degree.get(r.principal) ?? 0) + 1);
    degree.set(r.dependent, (degree.get(r.dependent) ?? 0) + 1);
  }
  const topHub = [...degree.entries()].sort((a, b) => b[1] - a[1])[0];
  if (topHub && topHub[1] >= 2) {
    hotspots.push(`Central entity ${topHub[0]} participates in ${topHub[1]} extracted relations.`);
  }
  if (hotspots.length === 0) {
    hotspots.push("No schema/DTO drift hotspots detected among paired shapes.");
  }

  const blindSpots: string[] = [];
  if (graph.coverage) {
    for (const [facet, cov] of Object.entries(graph.coverage)) {
      if (cov.status === "not-read" || cov.status === "partial") {
        blindSpots.push(`${facet} (${cov.status}): ${cov.reason ?? "limited static visibility"}`);
      }
    }
  }
  if (graph.warnings.length > 0) {
    blindSpots.push(`${graph.warnings.length} extraction warning${graph.warnings.length === 1 ? "" : "s"} recorded.`);
  }
  if (blindSpots.length === 0) {
    blindSpots.push("All active extraction facets completed with zero recorded warnings.");
  }

  const langs = graph.serviceProfile?.languages.map((l) => l.name) ?? [];
  const fws = graph.serviceProfile?.frameworks.map((f) => f.name) ?? [];
  const stackPart = [...langs, ...fws].length > 0 ? ` using ${[...langs, ...fws].join(", ")}` : "";

  const summary =
    `${repoName} models ${graph.entities.length} entit${graph.entities.length === 1 ? "y" : "ies"} ` +
    `and ${graph.relations.length} relation${graph.relations.length === 1 ? "" : "s"} ` +
    `(${graph.provider}${stackPart}).`;

  const architecture =
    `Extracted ${graph.shapes.length} data shape${graph.shapes.length === 1 ? "" : "s"}, ` +
    `${graph.routes.length} HTTP route${graph.routes.length === 1 ? "" : "s"}, ` +
    `and ${graph.clientCalls.length} client call${graph.clientCalls.length === 1 ? "" : "s"} ` +
    `across ${areas.length} feature area${areas.length === 1 ? "" : "s"}.`;

  const briefCitations = uniqueSorted(graph.entities.slice(0, 6).map((e) => e.file));
  const brief: ExecutiveBrief = {
    summary,
    architecture,
    hotspots: hotspots.slice(0, 6),
    blindSpots: blindSpots.slice(0, 6),
    citations: briefCitations,
    tier: "deterministic",
    verified: true,
    factHash: hashFacts({
      graphDigest,
      entities: graph.entities.length,
      relations: graph.relations.length,
      shapes: graph.shapes.length,
      routes: graph.routes.length,
      hotspots,
      blindSpots,
    }),
    updatedAt: nowIso,
  };

  const totalItems = 1 + areas.length + Object.keys(entities).length + Object.keys(cardGlosses).length;

  return {
    version: 1,
    repoId,
    repoName,
    graphDigest,
    updatedAt: nowIso,
    brief,
    areas,
    entities,
    cardGlosses,
    stats: {
      totalItems,
      llmItems: 0,
      deterministicFallback: totalItems,
      rejectedCount: 0,
    },
  };
}
