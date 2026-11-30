import type { EntityGraph } from "@psq/schema";
import type { StudyCard } from "@psq/srs";
import { buildDeterministicGuide } from "./deterministic.js";
import { createHttpProvider, resolveInterpretConfig, type LlmProvider } from "./provider.js";
import type {
  InterpretJobStatus,
  InterpretTier,
  RepoGuideCache,
} from "./types.js";
import { collectKnownFiles, verifyCommentary } from "./verify.js";

/**
 * Incremental async background grinder (`InterpretEngine`, M4).
 *
 * Guarantees:
 *  - `getGuide()` ALWAYS returns a complete, verified `RepoGuideCache`
 *    immediately (reusing persisted items whose `factHash` still matches and
 *    filling any gaps deterministically).
 *  - `startBackground()` grinds only stale/unupgraded items one at a time
 *    (`concurrency = 1`), verifies every LLM output in code, retries once with
 *    exact rejection reasons, and falls back to verified deterministic text.
 */

const SYSTEM_PROMPT = [
  "You are a terse senior staff engineer writing plain-English codebase notes.",
  "Ground every claim strictly in the provided JSON facts.",
  "If a relation or shape mirror is marked inferred, keep it hedged (never call it an enforced DB constraint).",
  "Avoid filler words (delve, comprehensive, robust, leverages, seamless, holistic).",
  "Keep sentences crisp and under 28 words.",
  "Return ONLY valid JSON matching the requested keys.",
].join(" ");

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        const parsed = JSON.parse(trimmed.slice(start, end + 1));
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** Merge a previously cached guide into a fresh deterministic baseline, reusing matching `factHash` LLM items. */
export function mergeGuideCache(
  baseline: RepoGuideCache,
  previous: RepoGuideCache | null | undefined,
): RepoGuideCache {
  if (!previous) return baseline;

  const brief =
    previous.brief.factHash === baseline.brief.factHash &&
    previous.brief.verified &&
    previous.brief.tier !== "deterministic"
      ? previous.brief
      : baseline.brief;

  const prevAreaByKey = new Map(previous.areas.map((a) => [a.key, a]));
  const areas = baseline.areas.map((a) => {
    const old = prevAreaByKey.get(a.key);
    return old && old.factHash === a.factHash && old.verified && old.tier !== "deterministic" ? old : a;
  });

  const entities: RepoGuideCache["entities"] = {};
  for (const [name, e] of Object.entries(baseline.entities)) {
    const old = previous.entities[name];
    entities[name] =
      old && old.factHash === e.factHash && old.verified && old.tier !== "deterministic" ? old : e;
  }

  const cardGlosses: RepoGuideCache["cardGlosses"] = {};
  for (const [id, g] of Object.entries(baseline.cardGlosses)) {
    const old = previous.cardGlosses[id];
    cardGlosses[id] =
      old && old.factHash === g.factHash && old.verified && old.tier !== "deterministic" ? old : g;
  }

  const next: RepoGuideCache = {
    ...baseline,
    brief,
    areas,
    entities,
    cardGlosses,
  };
  return recomputeStats(next, previous.stats.rejectedCount);
}

function recomputeStats(guide: RepoGuideCache, rejectedCount: number): RepoGuideCache {
  let llmItems = 0;
  let totalItems = 1;
  if (guide.brief.tier !== "deterministic") llmItems += 1;

  for (const a of guide.areas) {
    totalItems += 1;
    if (a.tier !== "deterministic") llmItems += 1;
  }
  for (const e of Object.values(guide.entities)) {
    totalItems += 1;
    if (e.tier !== "deterministic") llmItems += 1;
  }
  for (const g of Object.values(guide.cardGlosses)) {
    totalItems += 1;
    if (g.tier !== "deterministic") llmItems += 1;
  }

  return {
    ...guide,
    stats: {
      totalItems,
      llmItems,
      deterministicFallback: totalItems - llmItems,
      rejectedCount,
    },
  };
}

export interface InterpretPersistence {
  load(repoId: string): RepoGuideCache | null;
  save(repoId: string, cache: RepoGuideCache): void;
}

export interface InterpretRepoInput {
  repoId: string;
  repoName: string;
  graphDigest: string;
  graph: EntityGraph;
  cards: readonly StudyCard[];
}

export class InterpretEngine {
  private readonly provider: LlmProvider;
  private readonly persistence?: InterpretPersistence;
  private readonly maxItemsPerRun: number;
  private readonly memory = new Map<string, RepoGuideCache>();
  private readonly statuses = new Map<string, InterpretJobStatus>();
  private readonly activeJobs = new Map<string, Promise<RepoGuideCache>>();

  constructor(options: {
    provider?: LlmProvider;
    persistence?: InterpretPersistence;
    maxItemsPerRun?: number;
    env?: NodeJS.ProcessEnv;
  } = {}) {
    const cfg = resolveInterpretConfig(options.env);
    this.provider = options.provider ?? createHttpProvider(cfg);
    this.persistence = options.persistence;
    this.maxItemsPerRun = options.maxItemsPerRun ?? cfg.maxItemsPerRun;
  }

  getStatus(repoId: string): InterpretJobStatus {
    return (
      this.statuses.get(repoId) ?? {
        state: "idle",
        tierConfigured: this.provider.tierConfigured,
        cloudAllowed: this.provider.cloudAllowed,
        completed: 0,
        total: 0,
        verifiedCount: 0,
        rejectedCount: 0,
        lastError: null,
        updatedAt: null,
      }
    );
  }

  /** Synchronously returns a complete, verified guide (cache + deterministic baseline). */
  getGuide(input: InterpretRepoInput): RepoGuideCache {
    const baseline = buildDeterministicGuide(input);
    const existing = this.memory.get(input.repoId) ?? this.persistence?.load(input.repoId) ?? null;
    const merged = mergeGuideCache(baseline, existing);
    this.memory.set(input.repoId, merged);
    if (!this.statuses.has(input.repoId)) {
      this.statuses.set(input.repoId, {
        state: this.provider.tierConfigured === "deterministic" ? "done" : "idle",
        tierConfigured: this.provider.tierConfigured,
        cloudAllowed: this.provider.cloudAllowed,
        completed: merged.stats.totalItems,
        total: merged.stats.totalItems,
        verifiedCount: merged.stats.totalItems,
        rejectedCount: merged.stats.rejectedCount,
        lastError: null,
        updatedAt: merged.updatedAt,
      });
    }
    return merged;
  }

  /**
   * Starts (or joins) an incremental background interpretation pass.
   * Safe to call fire-and-forget from HTTP handlers; never rejects unhandled.
   */
  run(
    input: InterpretRepoInput,
    opts: { force?: boolean; cloudPolish?: boolean } = {},
  ): Promise<RepoGuideCache> {
    const running = this.activeJobs.get(input.repoId);
    if (running) return running;

    const job = this.execute(input, opts).finally(() => {
      this.activeJobs.delete(input.repoId);
    });
    this.activeJobs.set(input.repoId, job);
    return job;
  }

  private async askVerified<T extends Record<string, unknown>>(params: {
    tier: "local" | "cloud";
    prompt: string;
    knownFiles: ReadonlySet<string>;
    citations: readonly string[];
    hasInferred: boolean;
    extractText: (obj: Record<string, unknown>) => string | null;
    parse: (obj: Record<string, unknown>) => T | null;
    maxChars?: number;
  }): Promise<{ value: T; tier: InterpretTier } | { value: null; rejected: boolean; error?: string }> {
    let feedback = "";
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const fullPrompt =
        attempt === 0
          ? params.prompt
          : `${params.prompt}\n\nYour previous draft failed verification:\n${feedback}\nFix every issue and return JSON only.`;
      try {
        const raw = await this.provider.complete({
          tier: params.tier,
          system: SYSTEM_PROMPT,
          prompt: fullPrompt,
        });
        const obj = extractJsonObject(raw);
        if (!obj) {
          feedback = "- Response was not a JSON object.";
          continue;
        }
        const candidateText = params.extractText(obj);
        if (!candidateText) {
          feedback = "- Required text fields were missing or empty.";
          continue;
        }
        const verdict = verifyCommentary({
          text: candidateText,
          citations: params.citations,
          knownFiles: params.knownFiles,
          hasInferred: params.hasInferred,
          maxChars: params.maxChars,
        });
        if (!verdict.ok) {
          feedback = verdict.reasons.map((r) => `- ${r}`).join("\n");
          continue;
        }
        const parsed = params.parse(obj);
        if (!parsed) {
          feedback = "- JSON fields had wrong types.";
          continue;
        }
        const usedTier: InterpretTier =
          params.tier === "cloud" && this.provider.cloudAllowed ? "cloud" : "local";
        return { value: parsed, tier: usedTier };
      } catch (err) {
        return { value: null, rejected: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
    return { value: null, rejected: true };
  }

  private async execute(
    input: InterpretRepoInput,
    opts: { force?: boolean; cloudPolish?: boolean },
  ): Promise<RepoGuideCache> {
    const baseline = buildDeterministicGuide(input);
    const previous = opts.force
      ? null
      : (this.memory.get(input.repoId) ?? this.persistence?.load(input.repoId) ?? null);
    let guide = mergeGuideCache(baseline, previous);
    this.memory.set(input.repoId, guide);

    if (this.provider.tierConfigured === "deterministic") {
      this.persistence?.save(input.repoId, guide);
      this.statuses.set(input.repoId, {
        state: "done",
        tierConfigured: "deterministic",
        cloudAllowed: false,
        completed: guide.stats.totalItems,
        total: guide.stats.totalItems,
        verifiedCount: guide.stats.totalItems,
        rejectedCount: guide.stats.rejectedCount,
        lastError: null,
        updatedAt: guide.updatedAt,
      });
      return guide;
    }

    const knownFiles = collectKnownFiles(input.graph);
    let rejectedCount = guide.stats.rejectedCount;
    let lastError: string | null = null;
    let degraded = false;
    let processed = 0;

    // Queue only items that still need LLM upgrade (incremental by factHash)
    const needBrief = opts.force || guide.brief.tier === "deterministic" || (opts.cloudPolish && this.provider.cloudAllowed && guide.brief.tier !== "cloud");
    const entityKeys = Object.keys(guide.entities).filter(
      (k) => opts.force || guide.entities[k]!.tier === "deterministic",
    );
    const cardKeys = Object.keys(guide.cardGlosses)
      .filter((k) => opts.force || guide.cardGlosses[k]!.tier === "deterministic")
      .slice(0, this.maxItemsPerRun);

    const totalWork = (needBrief ? 1 : 0) + entityKeys.length + cardKeys.length;
    const updateStatus = (state: InterpretJobStatus["state"]) => {
      this.statuses.set(input.repoId, {
        state,
        tierConfigured: this.provider.tierConfigured,
        cloudAllowed: this.provider.cloudAllowed,
        completed: processed,
        total: totalWork,
        verifiedCount: guide.stats.llmItems,
        rejectedCount,
        lastError,
        updatedAt: new Date().toISOString(),
      });
    };
    updateStatus("running");

    // 1. Executive Brief (cloud if explicitly allowed & requested/configured, else local)
    if (needBrief) {
      const briefTier: "local" | "cloud" =
        this.provider.cloudAllowed && (opts.cloudPolish || this.provider.tierConfigured === "cloud")
          ? "cloud"
          : "local";
      const res = await this.askVerified({
        tier: briefTier,
        prompt:
          `Write a concise plain-English executive brief for repo "${input.repoName}". ` +
          `Facts: ${JSON.stringify({
            summary: guide.brief.summary,
            architecture: guide.brief.architecture,
            hotspots: guide.brief.hotspots,
            blindSpots: guide.brief.blindSpots,
            entities: Object.keys(guide.entities).slice(0, 20),
          })}. Return JSON: {"summary": string, "architecture": string}.`,
        knownFiles,
        citations: guide.brief.citations,
        hasInferred: input.graph.relations.some((r) => r.source === "inferred"),
        extractText: (o) =>
          typeof o["summary"] === "string" && typeof o["architecture"] === "string"
            ? `${o["summary"]} ${o["architecture"]}`
            : null,
        parse: (o) => ({
          summary: String(o["summary"]).trim(),
          architecture: String(o["architecture"]).trim(),
        }),
        maxChars: 900,
      });
      if (res.value) {
        guide = {
          ...guide,
          brief: {
            ...guide.brief,
            summary: res.value.summary,
            architecture: res.value.architecture,
            tier: res.tier,
            verified: true,
            updatedAt: new Date().toISOString(),
          },
        };
      } else {
        if (res.rejected) rejectedCount += 1;
        if (res.error) {
          lastError = res.error;
          degraded = true;
        }
      }
      processed += 1;
      guide = recomputeStats(guide, rejectedCount);
      this.memory.set(input.repoId, guide);
      updateStatus("running");
    }

    // 2. Entity guides (always local tier when available)
    for (const name of entityKeys) {
      if (degraded) break;
      const cur = guide.entities[name]!;
      const res = await this.askVerified({
        tier: "local",
        prompt:
          `Explain entity "${cur.name}" in plain English for a developer onboarding to "${input.repoName}". ` +
          `Facts: ${JSON.stringify({
            tableName: cur.tableName,
            role: cur.role,
            relationships: cur.relationships,
            driftNote: cur.driftNote,
            hasInferred: cur.hasInferred,
          })}. Return JSON: {"role": string, "relationships": string}.`,
        knownFiles,
        citations: cur.citations,
        hasInferred: cur.hasInferred,
        extractText: (o) =>
          typeof o["role"] === "string" && typeof o["relationships"] === "string"
            ? `${o["role"]} ${o["relationships"]}`
            : null,
        parse: (o) => ({
          role: String(o["role"]).trim(),
          relationships: String(o["relationships"]).trim(),
        }),
      });
      if (res.value) {
        guide.entities[name] = {
          ...cur,
          role: res.value.role,
          relationships: res.value.relationships,
          tier: res.tier,
          verified: true,
        };
      } else {
        if (res.rejected) rejectedCount += 1;
        if (res.error) {
          lastError = res.error;
          degraded = true;
        }
      }
      processed += 1;
      guide = recomputeStats(guide, rejectedCount);
      this.memory.set(input.repoId, guide);
      updateStatus("running");
    }

    // 3. Card companion glosses (Rule 1: only whyItMatters + optional mnemonic)
    const cardById = new Map(input.cards.map((c) => [c.id, c]));
    for (const cardId of cardKeys) {
      if (degraded) break;
      const cur = guide.cardGlosses[cardId]!;
      const card = cardById.get(cardId);
      if (!card) continue;
      const res = await this.askVerified({
        tier: "local",
        prompt:
          `Write a 1-2 sentence plain-English "why it matters" note for a flashcard back. ` +
          `Do NOT repeat the question or change the answer. ` +
          `Facts: ${JSON.stringify({
            section: card.section,
            subjects: card.subjects,
            prompt: card.prompt,
            canonicalAnswer: card.canonicalAnswer,
            rationale: card.rationale,
            hasInferred: cur.hasInferred,
          })}. Return JSON: {"whyItMatters": string, "mnemonic": string | null}.`,
        knownFiles,
        citations: cur.citations,
        hasInferred: cur.hasInferred,
        extractText: (o) =>
          typeof o["whyItMatters"] === "string"
            ? `${o["whyItMatters"]}${typeof o["mnemonic"] === "string" ? ` ${o["mnemonic"]}` : ""}`
            : null,
        parse: (o) => ({
          whyItMatters: String(o["whyItMatters"]).trim(),
          mnemonic: typeof o["mnemonic"] === "string" && o["mnemonic"].trim() !== "" ? o["mnemonic"].trim() : null,
        }),
        maxChars: 420,
      });
      if (res.value) {
        guide.cardGlosses[cardId] = {
          ...cur,
          whyItMatters: res.value.whyItMatters,
          mnemonic: res.value.mnemonic,
          tier: res.tier,
          verified: true,
        };
      } else {
        if (res.rejected) rejectedCount += 1;
        if (res.error) {
          lastError = res.error;
          degraded = true;
        }
      }
      processed += 1;
      guide = recomputeStats(guide, rejectedCount);
      this.memory.set(input.repoId, guide);
      updateStatus("running");
    }

    guide = { ...recomputeStats(guide, rejectedCount), updatedAt: new Date().toISOString() };
    this.memory.set(input.repoId, guide);
    this.persistence?.save(input.repoId, guide);
    updateStatus(degraded ? "degraded" : "done");
    return guide;
  }
}
