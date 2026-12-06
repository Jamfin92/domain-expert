import { describe, expect, it } from "vitest";
import type { SkillPack } from "@psq/schema";
import {
  buildDeterministicSkillGuide,
  SkillInterpretEngine,
  type LlmProvider,
} from "../src/index.js";

function samplePack(factHash = "aaaa1111bbbb2222"): SkillPack {
  return {
    kind: "skill-pack",
    id: "0123456789ab",
    name: "sample-pack",
    root: "/tmp/sample-pack",
    digest: "digest1234567890",
    extractedAt: "2026-12-05T00:00:00.000Z",
    categories: [{ category: "verify", count: 1 }],
    warnings: [],
    skills: [
      {
        slug: "blast-radius",
        title: "Blast Radius",
        kind: "skill",
        category: "verify",
        categorySource: "inferred",
        file: "skills/blast-radius/SKILL.md",
        lineCount: 42,
        wordCount: 380,
        frontmatter: {
          name: "blast-radius",
          description: "Find what a change could break outside the diff and prove safety by running code.",
          disableModelInvocation: true,
          icon: null,
          color: null,
          category: null,
        },
        summary: "Find what a change breaks somewhere else before it ships.",
        paragraphs: ["Find what a change breaks somewhere else before it ships."],
        triggers: ["blast radius of X", "/blast-radius"],
        guardrails: ["Never trust a writeup without running real code."],
        sections: [
          {
            heading: "Steps",
            level: 2,
            line: 14,
            bullets: [
              "Read the diff and symbols it changes.",
              "Find the one fact safety depends on and run code to prove it.",
            ],
            excerpt: "Read the diff and symbols it changes.",
          },
        ],
        codeBlocks: [],
        relatedSkills: [],
        linkedFiles: [],
        factHash,
      },
    ],
  };
}

describe("SkillInterpretEngine", () => {
  it("builds a verified deterministic baseline immediately with zero LLM calls", () => {
    const pack = samplePack();
    const guide = buildDeterministicSkillGuide(pack, "2026-12-05T00:00:00.000Z");

    expect(guide.stats.totalItems).toBe(1);
    expect(guide.stats.llmItems).toBe(0);
    const card = guide.cards["blast-radius"]!;
    expect(card.tier).toBe("deterministic");
    expect(card.verified).toBe(true);
    expect(card.watchOut).toContain("Never trust a writeup");
    expect(card.citations).toEqual(["skills/blast-radius/SKILL.md"]);
  });

  it("rejects slop drafts, retries with exact reasons, caches by factHash, and falls back safely", async () => {
    const pack = samplePack();
    let calls = 0;
    const provider: LlmProvider = {
      tierConfigured: "local",
      cloudAllowed: false,
      async complete(req) {
        calls += 1;
        if (calls === 1) {
          // Contains banned slop word "comprehensive" -> must be rejected and retried
          return JSON.stringify({
            tagline: "Run a comprehensive blast check before shipping.",
            whenToUse: "Use when reviewing a risky diff.",
            keyTakeaways: ["Check callers beyond grep."],
            watchOut: "Never trust an unrun writeup.",
          });
        }
        expect(req.prompt).toContain('Banned filler/slop word: "comprehensive"');
        return JSON.stringify({
          tagline: "Check downstream breakage outside your diff and prove safety by running code.",
          whenToUse: "Use before shipping a small diff whose side effects you do not fully trust.",
          keyTakeaways: [
            "Identify the single fact that makes the change safe.",
            "Prove that fact with an executed script or test.",
          ],
          watchOut: "Never rely on a prose writeup alone.",
        });
      },
    };

    const engine = new SkillInterpretEngine({ provider });
    const upgraded = await engine.run(pack);

    expect(calls).toBe(2);
    expect(upgraded.stats.llmItems).toBe(1);
    expect(upgraded.cards["blast-radius"]!.tier).toBe("local");
    expect(upgraded.cards["blast-radius"]!.tagline).toContain("prove safety");

    // Re-running with identical factHash must reuse cache without calling provider again
    const cached = await engine.run(pack);
    expect(calls).toBe(2);
    expect(cached.cards["blast-radius"]!.tier).toBe("local");

    // Changing factHash invalidates cache
    const changed = samplePack("ffff9999eeee8888");
    const fresh = engine.getGuide(changed);
    expect(fresh.cards["blast-radius"]!.tier).toBe("deterministic");
  });
});
