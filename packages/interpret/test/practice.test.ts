import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { extract, extractSkillPack } from "@psq/extract";
import { buildBank, materialize } from "@psq/quiz";
import { projectSkillPackCards, projectStudyCards } from "@psq/srs";
import {
  buildDeterministicPracticeCache,
  PracticeFramingEngine,
  practiceDigestOf,
  verifyPracticeFraming,
  type LlmProvider,
} from "../src/index.js";

const REPO_ROOT = resolve(import.meta.dirname, "../../..");
const MINI_EFCORE = resolve(REPO_ROOT, "test/fixtures/mini-efcore");
const MINI_NODE = resolve(REPO_ROOT, "test/fixtures/mini-node");

describe("practice framing & agentic quiz re-interpretation (M6)", () => {
  it("builds stack-aware deterministic practice framings for C# / EF Core, TypeScript / Node, and ADRs with zero answer leakage", () => {
    // 1. C# / EF Core repo
    const efGraph = extract(MINI_EFCORE);
    const efSeeded = materialize(efGraph, { seed: 1337, rows: 15 });
    try {
      const qs = buildBank(efGraph, efSeeded, 1337);
      const cards = projectStudyCards(efGraph, qs);
      const cache = buildDeterministicPracticeCache({
        targetId: "efcore-trial",
        targetName: "mini-efcore",
        digest: practiceDigestOf(cards),
        cards,
        graph: efGraph,
      });

      expect(cache.stackLabel).toBe("C# / EF Core");
      expect(cache.stats.totalItems).toBe(cards.length);
      for (const card of cards) {
        const framing = cache.cards[card.id]!;
        expect(framing.verified).toBe(true);
        expect(framing.practiceConcept.length).toBeGreaterThan(4);
        expect(framing.teachingTakeaway.length).toBeGreaterThan(12);
        const verdict = verifyPracticeFraming({
          rawPrompt: card.prompt,
          canonicalAnswer: card.canonicalAnswer,
          framedPrompt: framing.framedPrompt,
          practiceConcept: framing.practiceConcept,
          teachingTakeaway: framing.teachingTakeaway,
          hasInferred: /\binferred\b/i.test(card.rationale),
        });
        expect(verdict.ok, `${card.id}: ${verdict.reasons.join("; ")}`).toBe(true);
      }
    } finally {
      efSeeded.close();
    }

    // 2. TypeScript / Node / SQLite repo
    const nodeGraph = extract(MINI_NODE);
    const nodeSeeded = materialize(nodeGraph, { seed: 1337, rows: 15 });
    try {
      const qs = buildBank(nodeGraph, nodeSeeded, 1337);
      const cards = projectStudyCards(nodeGraph, qs);
      const cache = buildDeterministicPracticeCache({
        targetId: "node-trial",
        targetName: "mini-node",
        digest: practiceDigestOf(cards),
        cards,
        graph: nodeGraph,
      });
      expect(cache.stackLabel).toContain("SQLite");
      const driftCard = cards.find((c) => c.generator === "field-drift");
      expect(driftCard).toBeDefined();
      expect(cache.cards[driftCard!.id]!.practiceConcept).toBe("API Contract vs. Storage Schema Drift");
    } finally {
      nodeSeeded.close();
    }

    // 3. Governance / ADR / Golden-path lesson pack
    const pack = extractSkillPack(REPO_ROOT);
    const { cards: lessonCards } = projectSkillPackCards(pack, 1337);
    const lessonCache = buildDeterministicPracticeCache({
      targetId: pack.id,
      targetName: pack.name,
      digest: practiceDigestOf(lessonCards),
      cards: lessonCards,
      pack,
    });
    expect(lessonCache.stackLabel).toBe("Architecture & Governance");
    const adrCard = lessonCards.find((c) => c.generator === "lesson-summary-mcq")!;
    expect(lessonCache.cards[adrCard.id]!.framedPrompt).toContain("Engineering scenario:");
  });

  it("rejects LLM drafts that leak the canonical answer or contain slop, then accepts clean retries", async () => {
    const pack = extractSkillPack(REPO_ROOT);
    const { cards } = projectSkillPackCards(pack, 1337);
    const first = cards[0]!;
    let calls = 0;

    const mockProvider: LlmProvider = {
      tierConfigured: "local",
      cloudAllowed: false,
      async complete() {
        calls += 1;
        if (calls === 1) {
          // Hostile draft #1: leaks canonical answer!
          return JSON.stringify({
            practiceConcept: "Single Owner Modules",
            framedPrompt: `Which architectural law like ${first.canonicalAnswer} prevents duplicate helpers across shells?`,
            conceptHint: "Look for single ownership.",
            teachingTakeaway: "Keeping one owner prevents drift across CLI and HTTP shells.",
          });
        }
        // Clean retry #2: abstract scenario, zero leak, zero slop!
        return JSON.stringify({
          practiceConcept: "Single-Owner Module Boundaries",
          framedPrompt:
            "When CLI, HTTP, and MCP shells duplicate helper logic, subtle drift creeps in. Which architectural law binds every core concept to one canonical module?",
          conceptHint: "Match the law that eliminates competing helper copies.",
          teachingTakeaway:
            "Deleting duplicate helpers in the same change keeps every shell aligned on one source of truth.",
        });
      },
    };

    const engine = new PracticeFramingEngine({ provider: mockProvider, maxItemsPerRun: 1 });
    const result = await engine.run({
      targetId: pack.id,
      targetName: pack.name,
      digest: practiceDigestOf(cards),
      cards: [first],
      pack,
    });

    expect(calls).toBe(2);
    expect(result.cards[first.id]!.tier).toBe("local");
    expect(result.cards[first.id]!.verified).toBe(true);
    expect(result.cards[first.id]!.framedPrompt).toContain("CLI, HTTP, and MCP shells");
    expect(result.cards[first.id]!.framedPrompt).not.toContain(first.canonicalAnswer);
  });
});
