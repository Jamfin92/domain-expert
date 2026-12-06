import type { SkillCardCommentary, SkillCategory, SkillDoc } from "./api";

/**
 * Curated 5-swatch palette definitions for vertical bento skill infographs.
 *
 * Each category carries a 5-stop editorial swatch bar (mirroring social-media
 * palette posters) plus subtle surface/badge classes that stay legible in both
 * light and dark themes.
 */
export interface CategoryPalette {
  category: SkillCategory;
  label: string;
  shortLabel: string;
  subtitle: string;
  /** Five ordered hex swatches rendered as the top palette bar on every card. */
  swatches: readonly [string, string, string, string, string];
  /** Primary dot/accent hex used in filter pills and vertical edge accents. */
  accent: string;
  /** Tailwind classes for tinted pill/surface accents. */
  pillClass: string;
  tintClass: string;
}

export const CATEGORY_PALETTES: Record<SkillCategory, CategoryPalette> = {
  verify: {
    category: "verify",
    label: "Verify & Ship",
    shortLabel: "Verify",
    subtitle: "Prove behavior, stress-test diffs, and catch regressions",
    swatches: ["#064E3B", "#047857", "#10B981", "#6EE7B7", "#D1FAE5"],
    accent: "#10B981",
    pillClass:
      "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
    tintClass:
      "bg-emerald-500/[0.06] border-emerald-500/20 dark:bg-emerald-500/[0.09] dark:border-emerald-400/20",
  },
  workflow: {
    category: "workflow",
    label: "Workflow & Modes",
    shortLabel: "Workflow",
    subtitle: "Playbooks, orchestration, delegation, and improvement loops",
    swatches: ["#1E3A8A", "#1D4ED8", "#3B82F6", "#93C5FD", "#DBEAFE"],
    accent: "#3B82F6",
    pillClass:
      "border-blue-500/35 bg-blue-500/10 text-blue-700 dark:text-blue-300",
    tintClass:
      "bg-blue-500/[0.06] border-blue-500/20 dark:bg-blue-500/[0.09] dark:border-blue-400/20",
  },
  understand: {
    category: "understand",
    label: "Understand & Frame",
    shortLabel: "Understand",
    subtitle: "Trace mechanics, sharpen prompts, and catch up cleanly",
    swatches: ["#4C1D95", "#6D28D9", "#8B5CF6", "#C4B5FD", "#EDE9FE"],
    accent: "#8B5CF6",
    pillClass:
      "border-violet-500/35 bg-violet-500/10 text-violet-700 dark:text-violet-300",
    tintClass:
      "bg-violet-500/[0.06] border-violet-500/20 dark:bg-violet-500/[0.09] dark:border-violet-400/20",
  },
  design: {
    category: "design",
    label: "Design & Craft",
    shortLabel: "Design",
    subtitle: "Architecture, statecharts, TypeScript rigor, and clean prose",
    swatches: ["#78350F", "#B45309", "#F59E0B", "#FCD34D", "#FEF3C7"],
    accent: "#F59E0B",
    pillClass:
      "border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300",
    tintClass:
      "bg-amber-500/[0.06] border-amber-500/20 dark:bg-amber-500/[0.09] dark:border-amber-400/20",
  },
  principle: {
    category: "principle",
    label: "Principles",
    shortLabel: "Principles",
    subtitle: "One-rule mental models and steering vocabulary",
    swatches: ["#881337", "#BE123C", "#F43F5E", "#FDA4AF", "#FFE4E6"],
    accent: "#F43F5E",
    pillClass:
      "border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300",
    tintClass:
      "bg-rose-500/[0.06] border-rose-500/20 dark:bg-rose-500/[0.09] dark:border-rose-400/20",
  },
  governance: {
    category: "governance",
    label: "Laws & ADRs",
    shortLabel: "ADRs",
    subtitle: "Architectural decision records and enforceable codebase invariants",
    swatches: ["#134E4A", "#0F766E", "#14B8A6", "#5EEAD4", "#CCFBF1"],
    accent: "#14B8A6",
    pillClass:
      "border-teal-500/35 bg-teal-500/10 text-teal-700 dark:text-teal-300",
    tintClass:
      "bg-teal-500/[0.06] border-teal-500/20 dark:bg-teal-500/[0.09] dark:border-teal-400/20",
  },
  general: {
    category: "general",
    label: "General",
    shortLabel: "General",
    subtitle: "Additional skills extracted from the pack",
    swatches: ["#1E293B", "#475569", "#64748B", "#CBD5E1", "#F1F5F9"],
    accent: "#64748B",
    pillClass:
      "border-slate-500/35 bg-slate-500/10 text-slate-700 dark:text-slate-300",
    tintClass:
      "bg-slate-500/[0.06] border-slate-500/20 dark:bg-slate-500/[0.09] dark:border-slate-400/20",
  },
};

export function readTimeLabel(wordCount: number): string {
  const mins = Math.max(1, Math.round(wordCount / 200));
  return `${mins} min`;
}

export function invocationLabel(disableModelInvocation: boolean | null): string {
  if (disableModelInvocation === true) return "Explicit /";
  if (disableModelInvocation === false) return "Auto-load";
  return "Default";
}

export function filterSkillDocs(
  skills: readonly SkillDoc[],
  commentary: Readonly<Record<string, SkillCardCommentary>>,
  opts: { category?: SkillCategory | "all"; query?: string },
): SkillDoc[] {
  const needle = opts.query?.trim().toLowerCase() ?? "";
  return skills.filter((s) => {
    if (opts.category && opts.category !== "all" && s.category !== opts.category) {
      return false;
    }
    if (!needle) return true;
    const c = commentary[s.slug];
    const haystack = [
      s.slug,
      s.title,
      s.category,
      s.summary,
      s.frontmatter.description ?? "",
      ...s.triggers,
      ...s.guardrails,
      ...s.relatedSkills,
      ...s.sections.map((sec) => `${sec.heading} ${sec.excerpt} ${sec.bullets.join(" ")}`),
      ...(c ? [c.tagline, c.whenToUse, ...c.keyTakeaways, c.watchOut ?? ""] : []),
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(needle);
  });
}
