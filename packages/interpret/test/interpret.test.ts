import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { extract } from "@psq/extract";
import { buildBank, materialize } from "@psq/quiz";
import { projectStudyCards } from "@psq/srs";
import {
  buildDeterministicGuide,
  collectKnownFiles,
  createHttpProvider,
  InterpretEngine,
  resolveInterpretConfig,
  verifyCommentary,
  type LlmProvider,
  type RepoGuideCache,
} from "@psq/interpret";

const FIXTURE = resolve(import.meta.dirname, "../../../test/fixtures/mini-efcore");

describe("buildDeterministicGuide", () => {
  it("builds verified baseline brief, entity guides, and card glosses with grounded citations", () => {
    const graph = extract(FIXTURE);
    const seeded = materialize(graph, { seed: 7, rows: 5 });
    try {
      const cards = projectStudyCards(graph, buildBank(graph, seeded, 7));
      const guide = buildDeterministicGuide({
        repoId: "0123456789ab",
        repoName: "mini-efcore",
        graphDigest: "digest-1",
        graph,
        cards,
      });

      expect(guide.brief.tier).toBe("deterministic");
      expect(guide.brief.verified).toBe(true);
      expect(guide.brief.summary).toContain("mini-efcore");
      expect(Object.keys(guide.entities).length).toBe(graph.entities.length);
      expect(Object.keys(guide.cardGlosses).length).toBe(cards.length);

      const knownFiles = collectKnownFiles(graph);
      for (const entity of Object.values(guide.entities)) {
        expect(entity.verified).toBe(true);
        for (const c of entity.citations) {
          expect(knownFiles.has(c)).toBe(true);
        }
      }
    } finally {
      seeded.db.close();
    }
  });
});

describe("verifyCommentary", () => {
  const knownFiles = new Set(["src/Models/Order.cs", "src/Dtos/OrderDto.cs"]);

  it("accepts crisp, grounded engineering prose", () => {
    const res = verifyCommentary({
      text: "Order stores customer purchases and links each line item to a product row.",
      citations: ["src/Models/Order.cs"],
      knownFiles,
      hasInferred: false,
    });
    expect(res.ok).toBe(true);
  });

  it("rejects unknown file citations, AI slop words, and unhedged inferred FK claims (Rule 4)", () => {
    const badCite = verifyCommentary({
      text: "Order tracks purchases for each account.",
      citations: ["src/Fake/Hallucinated.cs:42"],
      knownFiles,
      hasInferred: false,
    });
    expect(badCite.ok).toBe(false);
    expect(badCite.reasons[0]).toContain("Unknown file citation");

    const slop = verifyCommentary({
      text: "This comprehensive and robust model seamlessly leverages Orders to empower users.",
      citations: ["src/Models/Order.cs"],
      knownFiles,
      hasInferred: false,
    });
    expect(slop.ok).toBe(false);
    expect(slop.reasons.some((r) => r.includes("slop"))).toBe(true);

    const unhedged = verifyCommentary({
      text: "This link is an enforced foreign-key constraint between Order and Customer.",
      citations: ["src/Models/Order.cs"],
      knownFiles,
      hasInferred: true,
    });
    expect(unhedged.ok).toBe(false);
    expect(unhedged.reasons[0]).toContain("Rule 4");

    const hedged = verifyCommentary({
      text: "This link is inferred by naming convention and may not be an enforced foreign-key constraint.",
      citations: ["src/Models/Order.cs"],
      knownFiles,
      hasInferred: true,
    });
    expect(hedged.ok).toBe(true);
  });
});

describe("resolveInterpretConfig & hybrid InterpretEngine", () => {
  it("refuses cloud escalation whenever PSQ_LOCAL_ONLY=1", () => {
    const cfg = resolveInterpretConfig({
      PSQ_LOCAL_ONLY: "1",
      PSQ_INTERPRET_ALLOW_CLOUD: "1",
      PSQ_INTERPRET_CLOUD_URL: "https://api.example.com/v1/messages",
      PSQ_INTERPRET_CLOUD_MODEL: "frontier-model",
    });
    expect(cfg.cloud).toBeNull();
    const provider = createHttpProvider(cfg);
    expect(provider.cloudAllowed).toBe(false);
    expect(provider.tierConfigured).toBe("deterministic");
  });

  it("grinds locally, retries rejected slop once, falls back cleanly, and reuses unchanged factHash cache", async () => {
    const graph = extract(FIXTURE);
    const seeded = materialize(graph, { seed: 7, rows: 5 });
    try {
      const cards = projectStudyCards(graph, buildBank(graph, seeded, 7)).slice(0, 3);
      let calls = 0;
      let briefAttempts = 0;
      const mockProvider: LlmProvider = {
        tierConfigured: "local",
        cloudAllowed: false,
        async complete(req) {
          calls += 1;
          if (req.prompt.includes("executive brief")) {
            briefAttempts += 1;
            if (briefAttempts === 1) {
              // First draft has banned slop -> verifier must reject and trigger retry
              return JSON.stringify({
                summary: "This comprehensive robust repo seamlessly leverages entities.",
                architecture: "A holistic tapestry of tables.",
              });
            }
            return JSON.stringify({
              summary: "Tracks entities and relations extracted from the EF Core context.",
              architecture: "Maps C# models to relational tables with deterministic quiz checks.",
            });
          }
          if (req.prompt.includes("Explain entity")) {
            return JSON.stringify({
              role: "Stores domain records for this table in the EF Core schema.",
              relationships: "Links to related tables according to extracted keys.",
            });
          }
          return JSON.stringify({
            whyItMatters: "Knowing this relation prevents invalid writes during schema changes.",
            mnemonic: null,
          });
        },
      };

      let persisted: RepoGuideCache | null = null;
      const engine = new InterpretEngine({
        provider: mockProvider,
        persistence: {
          load: () => persisted,
          save: (_id, c) => {
            persisted = c;
          },
        },
      });

      const input = {
        repoId: "0123456789ab",
        repoName: "mini-efcore",
        graphDigest: "digest-1",
        graph,
        cards,
      };

      // Instant baseline before running worker
      const initial = engine.getGuide(input);
      expect(initial.brief.tier).toBe("deterministic");

      // Run background worker -> retries rejected brief, upgrades entities + cards
      const upgraded = await engine.run(input);
      expect(briefAttempts).toBe(2);
      expect(upgraded.brief.tier).toBe("local");
      expect(upgraded.brief.summary).toContain("EF Core context");
      expect(upgraded.stats.llmItems).toBe(1 + graph.entities.length + cards.length);
      expect(persisted).not.toBeNull();
      const firstRunCalls = calls;

      // Second run on unchanged graph -> 0 new LLM calls (100% cache hit by factHash!)
      const engine2 = new InterpretEngine({
        provider: mockProvider,
        persistence: {
          load: () => persisted,
          save: (_id, c) => {
            persisted = c;
          },
        },
      });
      await engine2.run(input);
      expect(calls).toBe(firstRunCalls);
    } finally {
      seeded.db.close();
    }
  });
});
