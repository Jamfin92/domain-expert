import { describe, expect, it } from "vitest";
import type { SkillCategory, SkillDoc } from "../src/lib/api";
import {
  CATEGORY_PALETTES,
  filterSkillDocs,
  invocationLabel,
  readTimeLabel,
} from "../src/lib/skill-palettes";

const ALL_CATEGORIES: SkillCategory[] = [
  "verify",
  "workflow",
  "understand",
  "design",
  "principle",
  "governance",
  "general",
];

function makeDoc(partial: Partial<SkillDoc> & { slug: string; category: SkillCategory }): SkillDoc {
  return {
    title: partial.title ?? partial.slug,
    kind: partial.kind ?? "skill",
    categorySource: "inferred",
    file: `skills/${partial.slug}/SKILL.md`,
    lineCount: 20,
    wordCount: 250,
    frontmatter: {
      name: partial.slug,
      description: null,
      disableModelInvocation: true,
      icon: null,
      color: null,
      category: null,
    },
    summary: "",
    paragraphs: [],
    triggers: [],
    guardrails: [],
    sections: [],
    codeBlocks: [],
    relatedSkills: [],
    linkedFiles: [],
    factHash: "0123456789abcdef",
    ...partial,
  };
}

describe("skill-palettes", () => {
  it("defines a 5-swatch palette for every SkillCategory", () => {
    for (const cat of ALL_CATEGORIES) {
      const p = CATEGORY_PALETTES[cat];
      expect(p.category).toBe(cat);
      expect(p.swatches).toHaveLength(5);
      for (const hex of p.swatches) {
        expect(hex).toMatch(/^#[0-9A-Fa-f]{6}$/);
      }
    }
  });

  it("filters skills by category and query across triggers and commentary", () => {
    const docs = [
      makeDoc({
        slug: "interrogate",
        title: "Interrogate",
        category: "verify",
        triggers: ["adversarial review"],
      }),
      makeDoc({
        slug: "architect",
        title: "Architect",
        category: "design",
        summary: "Sketch types and module boundaries before code.",
      }),
    ];

    expect(filterSkillDocs(docs, {}, { category: "verify" }).map((d) => d.slug)).toEqual([
      "interrogate",
    ]);
    expect(filterSkillDocs(docs, {}, { query: "adversarial" }).map((d) => d.slug)).toEqual([
      "interrogate",
    ]);
    expect(filterSkillDocs(docs, {}, { query: "module boundaries" }).map((d) => d.slug)).toEqual([
      "architect",
    ]);
  });

  it("formats read time and invocation mode labels", () => {
    expect(readTimeLabel(50)).toBe("1 min");
    expect(readTimeLabel(620)).toBe("3 min");
    expect(invocationLabel(true)).toBe("Explicit /");
    expect(invocationLabel(false)).toBe("Auto-load");
    expect(invocationLabel(null)).toBe("Default");
  });
});
