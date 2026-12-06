import { z } from "zod";

/**
 * Deterministic contract for Markdown skill packs (`SKILL.md` collections)
 * rendered as vertical bento infographics and (later) projected into study decks.
 *
 * Kept separate from `EntityGraph` (with no circular import back to `index.ts`)
 * so code-repo invariants stay untouched while following the same provenance
 * and warn-never-guess rules.
 */

export const SkillFactSource = z.enum(["declared", "inferred"]);
export type SkillFactSource = z.infer<typeof SkillFactSource>;

export const SkillCategory = z.enum([
  "verify",
  "workflow",
  "understand",
  "design",
  "principle",
  "governance",
  "general",
]);
export type SkillCategory = z.infer<typeof SkillCategory>;

export const SkillKind = z.enum(["skill", "principle", "adr", "golden-path"]);
export type SkillKind = z.infer<typeof SkillKind>;

export const SkillWarningCode = z.enum([
  "missing-frontmatter",
  "missing-description",
  "broken-link",
  "duplicate-slug",
  "unreadable-file",
  "no-skills-found",
]);
export type SkillWarningCode = z.infer<typeof SkillWarningCode>;

export const SkillWarning = z.object({
  code: SkillWarningCode,
  file: z.string().nullable(),
  line: z.number().int().positive().nullable(),
  about: z.string().nullable(),
  text: z.string().min(1),
});
export type SkillWarning = z.infer<typeof SkillWarning>;

export const SkillFrontmatter = z.object({
  name: z.string().nullable(),
  description: z.string().nullable(),
  disableModelInvocation: z.boolean().nullable(),
  icon: z.string().nullable(),
  color: z.string().nullable(),
  category: z.string().nullable(),
});
export type SkillFrontmatter = z.infer<typeof SkillFrontmatter>;

export const SkillSection = z.object({
  heading: z.string(),
  level: z.number().int().min(2).max(4),
  line: z.number().int().positive(),
  bullets: z.array(z.string()),
  excerpt: z.string(),
});
export type SkillSection = z.infer<typeof SkillSection>;

export const SkillCodeBlock = z.object({
  lang: z.string(),
  line: z.number().int().positive(),
  snippet: z.string(),
});
export type SkillCodeBlock = z.infer<typeof SkillCodeBlock>;

export const SkillLink = z.object({
  label: z.string(),
  target: z.string(),
  exists: z.boolean(),
  line: z.number().int().positive(),
});
export type SkillLink = z.infer<typeof SkillLink>;

export const SkillDoc = z.object({
  slug: z.string(),
  title: z.string(),
  kind: SkillKind,
  category: SkillCategory,
  categorySource: SkillFactSource,
  /** Pack-relative path with forward slashes, e.g. `skills/interrogate/SKILL.md`. */
  file: z.string(),
  lineCount: z.number().int().nonnegative(),
  wordCount: z.number().int().nonnegative(),
  frontmatter: SkillFrontmatter,
  summary: z.string(),
  /** All substantive lead paragraphs before the first H2 (preserves short skills/principles in full). */
  paragraphs: z.array(z.string()),
  triggers: z.array(z.string()),
  guardrails: z.array(z.string()),
  sections: z.array(SkillSection),
  codeBlocks: z.array(SkillCodeBlock),
  relatedSkills: z.array(z.string()),
  linkedFiles: z.array(SkillLink),
  /** Deterministic sha256 prefix over the skill's extracted facts. */
  factHash: z.string(),
});
export type SkillDoc = z.infer<typeof SkillDoc>;

export const SkillCategorySummary = z.object({
  category: SkillCategory,
  count: z.number().int().nonnegative(),
});
export type SkillCategorySummary = z.infer<typeof SkillCategorySummary>;

export const SkillPack = z.object({
  kind: z.literal("skill-pack"),
  id: z.string(),
  name: z.string(),
  root: z.string(),
  digest: z.string(),
  extractedAt: z.string(),
  skills: z.array(SkillDoc),
  categories: z.array(SkillCategorySummary),
  warnings: z.array(SkillWarning),
});
export type SkillPack = z.infer<typeof SkillPack>;

export const SkillPackSummary = z.object({
  id: z.string(),
  name: z.string(),
  root: z.string(),
  digest: z.string(),
  skillCount: z.number().int().nonnegative(),
  principleCount: z.number().int().nonnegative(),
  warningCount: z.number().int().nonnegative(),
  categories: z.array(SkillCategorySummary),
});
export type SkillPackSummary = z.infer<typeof SkillPackSummary>;
