import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { extractSkillPack, summarizeSkillPack } from "../src/skills.js";

const tempDirs: string[] = [];

function makeTempPack(): string {
  const dir = mkdtempSync(join(tmpdir(), "psq-skills-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("extractSkillPack", () => {
  it("extracts frontmatter, sections, triggers, guardrails, code blocks, and cross-skill links deterministically", () => {
    const root = makeTempPack();
    mkdirSync(join(root, "skills/interrogate"), { recursive: true });
    mkdirSync(join(root, "skills/arena"), { recursive: true });
    mkdirSync(join(root, "skills/principle-prove-it-works"), { recursive: true });
    mkdirSync(join(root, "docs"), { recursive: true });
    writeFileSync(join(root, "docs/adapter.md"), "# Adapter\n");

    writeFileSync(
      join(root, "skills/interrogate/SKILL.md"),
      [
        "---",
        "name: interrogate",
        'description: "Use for \\"interrogate\\", \\"adversarial review\\", or /interrogate. Stress test a branch."',
        "disable-model-invocation: true",
        "---",
        "",
        "# Interrogate",
        "",
        "In Claude Code, read [the Claude Code adapter](../../docs/adapter.md) once per session.",
        "",
        "Adversaries try to break a change. Only proven findings survive.",
        "",
        "## Steps",
        "",
        "- Run **arena** adversaries in isolated worktrees.",
        "- Never report style nitpicks without a failing command.",
        "",
        "```bash",
        "/interrogate the branch before merging",
        "```",
        "",
        "See also [arena](../arena/SKILL.md) and [missing](../../docs/missing.md).",
      ].join("\n"),
    );

    writeFileSync(
      join(root, "skills/arena/SKILL.md"),
      [
        "---",
        "name: arena",
        "description: Run parallel attempts and merge the best solution.",
        "disable-model-invocation: false",
        "---",
        "",
        "# Arena",
        "",
        "Give every runner the same brief and cross-judge the results.",
      ].join("\n"),
    );

    writeFileSync(
      join(root, "skills/principle-prove-it-works/SKILL.md"),
      [
        "---",
        "name: principle-prove-it-works",
        "description: \"Apply before declaring done. Verify the real artifact, not 'it compiles.'\"",
        "disable-model-invocation: true",
        "---",
        "",
        "# Prove It Works",
        "",
        "Check the real output directly. Proxies do not count.",
        "",
        "Script the check when you can so reviewers can rerun it.",
      ].join("\n"),
    );

    const first = extractSkillPack(root, "2026-12-05T00:00:00.000Z");
    const second = extractSkillPack(root, "2026-12-05T00:00:00.000Z");

    expect(first).toEqual(second);
    expect(first.skills.map((s) => s.slug)).toEqual([
      "interrogate",
      "arena",
      "principle-prove-it-works",
    ]);

    const interrogate = first.skills.find((s) => s.slug === "interrogate")!;
    expect(interrogate.category).toBe("verify");
    expect(interrogate.categorySource).toBe("inferred");
    expect(interrogate.summary).toBe(
      "Adversaries try to break a change. Only proven findings survive.",
    );
    expect(interrogate.triggers).toContain("interrogate");
    expect(interrogate.triggers).toContain("adversarial review");
    expect(interrogate.triggers).toContain("/interrogate");
    expect(interrogate.guardrails).toContain(
      "Never report style nitpicks without a failing command.",
    );
    expect(interrogate.relatedSkills).toEqual(["arena"]);
    expect(interrogate.codeBlocks).toHaveLength(1);
    expect(interrogate.codeBlocks[0]!.snippet).toContain("/interrogate");

    // Broken link is warned rather than silently ignored
    expect(first.warnings.some((w) => w.code === "broken-link" && w.about === "docs/missing.md")).toBe(true);

    // Principle does NOT turn anti-example 'it compiles' into a trigger and keeps both lead paragraphs
    const principle = first.skills.find((s) => s.slug === "principle-prove-it-works")!;
    expect(principle.kind).toBe("principle");
    expect(principle.category).toBe("principle");
    expect(principle.triggers).toEqual([]);
    expect(principle.paragraphs).toHaveLength(2);

    const summary = summarizeSkillPack(first);
    expect(summary.skillCount).toBe(3);
    expect(summary.principleCount).toBe(1);
    expect(summary.warningCount).toBe(1);
  });

  it("warns on missing frontmatter and empty directories without guessing", () => {
    const empty = makeTempPack();
    const emptyPack = extractSkillPack(empty);
    expect(emptyPack.skills).toEqual([]);
    expect(emptyPack.warnings.map((w) => w.code)).toEqual(["no-skills-found"]);

    const bare = makeTempPack();
    mkdirSync(join(bare, "custom-skill"), { recursive: true });
    writeFileSync(join(bare, "custom-skill/SKILL.md"), "# Custom Skill\n\nDoes one focused job.\n");
    const barePack = extractSkillPack(bare);
    expect(barePack.skills).toHaveLength(1);
    expect(barePack.skills[0]!.slug).toBe("custom-skill");
    expect(barePack.warnings.some((w) => w.code === "missing-frontmatter")).toBe(true);
  });
});
