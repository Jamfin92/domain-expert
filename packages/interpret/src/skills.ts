import type { SkillDoc, SkillPack } from "@psq/schema";
import { createHttpProvider, resolveInterpretConfig, type LlmProvider } from "./provider.js";
import type {
  InterpretJobStatus,
  InterpretTier,
  RepoGuideStats,
} from "./types.js";
import { extractJsonObject, uniqueSorted } from "./shared.js";
import { verifyCommentary } from "./verify.js";

/**
 * Deterministic + verified non-deterministic interpretation layer for Markdown
 * skill packs (`@psq/interpret`).
 *
 * Mirrors `InterpretEngine`:
 *  - `buildDeterministicSkillGuide()` produces an instant, verified zero-LLM
 *    infographic commentary layer strictly from extracted `SkillPack` facts.
 *  - `SkillInterpretEngine.run()` optionally upgrades stale cards incrementally
 *    (by `factHash`) through a local or opt-in cloud LLM, gating every draft
 *    through `verifyCommentary()` before it can enter the cache.
 */

export interface SkillCardCommentary {
  slug: string;
  factHash: string;
  tagline: string;
  whenToUse: string;
  keyTakeaways: string[];
  watchOut: string | null;
  citations: string[];
  tier: InterpretTier;
  verified: boolean;
}

export interface SkillPackGuideCache {
  version: 1;
  packId: string;
  packName: string;
  packDigest: string;
  updatedAt: string;
  cards: Record<string, SkillCardCommentary>;
  stats: RepoGuideStats;
}

export interface SkillInterpretPersistence {
  load(packId: string): SkillPackGuideCache | null;
  save(packId: string, cache: SkillPackGuideCache): void;
}

const SKILL_SYSTEM_PROMPT = [
  "You are a concise staff engineer writing vertical infographic reference cards for developer skills.",
  "Ground every claim strictly in the provided JSON facts from SKILL.md.",
  "Never invent triggers, commands, or rules not present in the facts.",
  "Avoid filler words (delve, comprehensive, robust, leverages, seamless, holistic).",
  "Keep sentences crisp and under 28 words.",
  "Return ONLY valid JSON matching the requested keys.",
].join(" ");

function firstSentence(text: string, maxLen = 190): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return "";
  const match = /^(.+?[.!?])(?:\s|$)/.exec(cleaned);
  const candidate = match?.[1] ?? cleaned;
  if (candidate.length <= maxLen) return candidate;
  const slice = candidate.slice(0, maxLen - 1);
  const lastSpace = slice.lastIndexOf(" ");
  return `${(lastSpace > maxLen * 0.6 ? slice.slice(0, lastSpace) : slice).replace(/[,;:\s]+$/, "")}…`;
}

export function collectKnownSkillFiles(pack: SkillPack): Set<string> {
  const files = new Set<string>();
  for (const skill of pack.skills) {
    files.add(skill.file);
    for (const link of skill.linkedFiles) {
      if (link.exists) files.add(link.target);
    }
  }
  return files;
}

function deterministicCardFor(skill: SkillDoc): SkillCardCommentary {
  const tagline =
    firstSentence(skill.summary || skill.frontmatter.description || skill.title, 185) ||
    `${skill.title} (${skill.slug}).`;

  let whenToUse: string;
  if (skill.frontmatter.description) {
    whenToUse = firstSentence(skill.frontmatter.description, 220);
  } else if (skill.triggers.length > 0) {
    whenToUse = `Invoke with ${skill.triggers.slice(0, 4).join(", ")}.`;
  } else {
    whenToUse = tagline;
  }

  const takeaways: string[] = [];
  const seen = new Set<string>();
  const pushTakeaway = (raw: string) => {
    const t = raw.replace(/\s+/g, " ").trim();
    if (!t || t.length < 10) return;
    const key = t.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    takeaways.push(t);
  };

  for (const sec of skill.sections) {
    if (sec.bullets.length > 0) {
      pushTakeaway(`${sec.heading}: ${sec.bullets[0]!}`);
    } else if (sec.excerpt) {
      pushTakeaway(`${sec.heading}: ${firstSentence(sec.excerpt, 160)}`);
    }
    if (takeaways.length >= 4) break;
  }
  if (takeaways.length < 2) {
    for (const para of skill.paragraphs.slice(1)) {
      pushTakeaway(firstSentence(para, 180));
      if (takeaways.length >= 4) break;
    }
  }
  if (takeaways.length === 0 && skill.summary) {
    pushTakeaway(skill.summary);
  }

  const watchOut = skill.guardrails[0] ?? null;
  const citations = uniqueSorted([
    skill.file,
    ...skill.linkedFiles.filter((l) => l.exists).map((l) => l.target),
  ]);

  return {
    slug: skill.slug,
    factHash: skill.factHash,
    tagline,
    whenToUse,
    keyTakeaways: takeaways.slice(0, 4),
    watchOut,
    citations,
    tier: "deterministic",
    verified: true,
  };
}

export function buildDeterministicSkillGuide(
  pack: SkillPack,
  nowIso = new Date().toISOString(),
): SkillPackGuideCache {
  const cards: Record<string, SkillCardCommentary> = {};
  for (const skill of pack.skills) {
    cards[skill.slug] = deterministicCardFor(skill);
  }
  const totalItems = pack.skills.length;
  return {
    version: 1,
    packId: pack.id,
    packName: pack.name,
    packDigest: pack.digest,
    updatedAt: nowIso,
    cards,
    stats: {
      totalItems,
      llmItems: 0,
      deterministicFallback: totalItems,
      rejectedCount: 0,
    },
  };
}

function recomputeStats(cache: SkillPackGuideCache, rejectedCount: number): SkillPackGuideCache {
  const values = Object.values(cache.cards);
  const totalItems = values.length;
  const llmItems = values.filter((c) => c.tier !== "deterministic").length;
  return {
    ...cache,
    stats: {
      totalItems,
      llmItems,
      deterministicFallback: totalItems - llmItems,
      rejectedCount,
    },
  };
}

export function mergeSkillGuideCache(
  baseline: SkillPackGuideCache,
  previous: SkillPackGuideCache | null | undefined,
): SkillPackGuideCache {
  if (!previous) return baseline;
  const cards: Record<string, SkillCardCommentary> = {};
  for (const [slug, baseCard] of Object.entries(baseline.cards)) {
    const old = previous.cards[slug];
    cards[slug] =
      old && old.factHash === baseCard.factHash && old.verified && old.tier !== "deterministic"
        ? old
        : baseCard;
  }
  return recomputeStats({ ...baseline, cards }, previous.stats.rejectedCount);
}

export class SkillInterpretEngine {
  private readonly provider: LlmProvider;
  private readonly persistence?: SkillInterpretPersistence;
  private readonly maxItemsPerRun: number;
  private readonly memory = new Map<string, SkillPackGuideCache>();
  private readonly statuses = new Map<string, InterpretJobStatus>();
  private readonly activeJobs = new Map<string, Promise<SkillPackGuideCache>>();

  constructor(options: {
    provider?: LlmProvider;
    persistence?: SkillInterpretPersistence;
    maxItemsPerRun?: number;
    env?: NodeJS.ProcessEnv;
  } = {}) {
    const cfg = resolveInterpretConfig(options.env);
    this.provider = options.provider ?? createHttpProvider(cfg);
    this.persistence = options.persistence;
    this.maxItemsPerRun = options.maxItemsPerRun ?? cfg.maxItemsPerRun;
  }

  getStatus(packId: string): InterpretJobStatus {
    return (
      this.statuses.get(packId) ?? {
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

  getGuide(pack: SkillPack): SkillPackGuideCache {
    const baseline = buildDeterministicSkillGuide(pack);
    const existing = this.memory.get(pack.id) ?? this.persistence?.load(pack.id) ?? null;
    const merged = mergeSkillGuideCache(baseline, existing);
    this.memory.set(pack.id, merged);
    if (!this.statuses.has(pack.id)) {
      this.statuses.set(pack.id, {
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

  run(
    pack: SkillPack,
    opts: { force?: boolean; cloudPolish?: boolean } = {},
  ): Promise<SkillPackGuideCache> {
    const running = this.activeJobs.get(pack.id);
    if (running) return running;
    const job = this.execute(pack, opts).finally(() => {
      this.activeJobs.delete(pack.id);
    });
    this.activeJobs.set(pack.id, job);
    return job;
  }

  private async askVerifiedCard(params: {
    tier: "local" | "cloud";
    skill: SkillDoc;
    citations: readonly string[];
    knownFiles: ReadonlySet<string>;
  }): Promise<
    | {
        value: {
          tagline: string;
          whenToUse: string;
          keyTakeaways: string[];
          watchOut: string | null;
        };
        tier: InterpretTier;
      }
    | { value: null; rejected: boolean; error?: string }
  > {
    const basePrompt =
      `Synthesize an infographic reference card for developer skill "${params.skill.slug}" (${params.skill.title}). ` +
      `Facts: ${JSON.stringify({
        category: params.skill.category,
        description: params.skill.frontmatter.description,
        summary: params.skill.summary,
        paragraphs: params.skill.paragraphs.slice(0, 3),
        triggers: params.skill.triggers,
        guardrails: params.skill.guardrails,
        sections: params.skill.sections.slice(0, 6).map((s) => ({
          heading: s.heading,
          bullets: s.bullets.slice(0, 3),
          excerpt: s.excerpt,
        })),
      })}. Return JSON: {"tagline": string, "whenToUse": string, "keyTakeaways": string[], "watchOut": string | null}.`;

    let feedback = "";
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const prompt =
        attempt === 0
          ? basePrompt
          : `${basePrompt}\n\nYour previous draft failed verification:\n${feedback}\nFix every issue and return JSON only.`;
      try {
        const raw = await this.provider.complete({
          tier: params.tier,
          system: SKILL_SYSTEM_PROMPT,
          prompt,
          maxTokens: 420,
        });
        const obj = extractJsonObject(raw);
        if (!obj) {
          feedback = "- Response was not a JSON object.";
          continue;
        }
        const tagline = typeof obj["tagline"] === "string" ? obj["tagline"].trim() : "";
        const whenToUse = typeof obj["whenToUse"] === "string" ? obj["whenToUse"].trim() : "";
        const rawTakeaways = Array.isArray(obj["keyTakeaways"])
          ? obj["keyTakeaways"].filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.trim())
          : [];
        const watchOut =
          typeof obj["watchOut"] === "string" && obj["watchOut"].trim() !== ""
            ? obj["watchOut"].trim()
            : null;

        if (!tagline || !whenToUse || rawTakeaways.length === 0) {
          feedback = "- tagline, whenToUse, and at least one keyTakeaways item are required.";
          continue;
        }

        const combined = [tagline, whenToUse, ...rawTakeaways, ...(watchOut ? [watchOut] : [])].join(" ");
        const verdict = verifyCommentary({
          text: combined,
          citations: params.citations,
          knownFiles: params.knownFiles,
          hasInferred: false,
          maxChars: 1100,
        });
        if (!verdict.ok) {
          feedback = verdict.reasons.map((r) => `- ${r}`).join("\n");
          continue;
        }

        const usedTier: InterpretTier =
          params.tier === "cloud" && this.provider.cloudAllowed ? "cloud" : "local";
        return {
          value: {
            tagline,
            whenToUse,
            keyTakeaways: rawTakeaways.slice(0, 4),
            watchOut,
          },
          tier: usedTier,
        };
      } catch (err) {
        return {
          value: null,
          rejected: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }
    return { value: null, rejected: true };
  }

  private async execute(
    pack: SkillPack,
    opts: { force?: boolean; cloudPolish?: boolean },
  ): Promise<SkillPackGuideCache> {
    const baseline = buildDeterministicSkillGuide(pack);
    const previous = opts.force
      ? null
      : (this.memory.get(pack.id) ?? this.persistence?.load(pack.id) ?? null);
    let guide = mergeSkillGuideCache(baseline, previous);
    this.memory.set(pack.id, guide);

    if (this.provider.tierConfigured === "deterministic") {
      this.persistence?.save(pack.id, guide);
      this.statuses.set(pack.id, {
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

    const knownFiles = collectKnownSkillFiles(pack);
    const skillBySlug = new Map(pack.skills.map((s) => [s.slug, s]));
    const targetTier: "local" | "cloud" =
      this.provider.cloudAllowed && (opts.cloudPolish || this.provider.tierConfigured === "cloud")
        ? "cloud"
        : "local";

    const slugs = Object.keys(guide.cards)
      .filter((slug) => {
        const cur = guide.cards[slug]!;
        if (opts.force) return true;
        if (cur.tier === "deterministic") return true;
        if (targetTier === "cloud" && cur.tier !== "cloud") return true;
        return false;
      })
      .slice(0, this.maxItemsPerRun);

    let rejectedCount = guide.stats.rejectedCount;
    let lastError: string | null = null;
    let degraded = false;
    let processed = 0;

    const updateStatus = (state: InterpretJobStatus["state"]) => {
      this.statuses.set(pack.id, {
        state,
        tierConfigured: this.provider.tierConfigured,
        cloudAllowed: this.provider.cloudAllowed,
        completed: processed,
        total: slugs.length,
        verifiedCount: guide.stats.llmItems,
        rejectedCount,
        lastError,
        updatedAt: new Date().toISOString(),
      });
    };
    updateStatus("running");

    for (const slug of slugs) {
      if (degraded) break;
      const cur = guide.cards[slug]!;
      const skill = skillBySlug.get(slug);
      if (!skill) continue;

      const res = await this.askVerifiedCard({
        tier: targetTier,
        skill,
        citations: cur.citations,
        knownFiles,
      });

      if (res.value) {
        guide.cards[slug] = {
          ...cur,
          tagline: res.value.tagline,
          whenToUse: res.value.whenToUse,
          keyTakeaways: res.value.keyTakeaways,
          watchOut: res.value.watchOut,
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
      this.memory.set(pack.id, guide);
      updateStatus("running");
    }

    guide = { ...recomputeStats(guide, rejectedCount), updatedAt: new Date().toISOString() };
    this.memory.set(pack.id, guide);
    this.persistence?.save(pack.id, guide);
    updateStatus(degraded ? "degraded" : "done");
    return guide;
  }
}
