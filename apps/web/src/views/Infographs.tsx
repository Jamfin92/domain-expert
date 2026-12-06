import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  FolderOpen,
  GraduationCap,
  LayoutGrid,
  Link2,
  Loader2,
  PanelLeft,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  X,
} from "lucide-react";
import {
  api,
  type InterpretJobStatus,
  type InterpretTier,
  type SkillCardCommentary,
  type SkillCategory,
  type SkillDoc,
  type SkillPack,
  type SkillPackGuideCache,
  type SkillPackSummary,
} from "@/lib/api";
import { desktop, isDesktop } from "@/lib/desktop";
import {
  CATEGORY_PALETTES,
  filterSkillDocs,
  invocationLabel,
  readTimeLabel,
} from "@/lib/skill-palettes";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { SkillLessonPlan } from "@/views/SkillLessonPlan";
import { cn } from "@/lib/utils";

function tierLabel(tier: InterpretTier): string {
  if (tier === "cloud") return "cloud-verified";
  if (tier === "local") return "local-llm";
  return "deterministic";
}

function BentoPosterCard({
  skill,
  commentary,
  packRoot,
  expanded,
  highlighted,
  posterMode,
  onToggleExpand,
  onJumpSkill,
  onOpenFocus,
}: {
  skill: SkillDoc;
  commentary?: SkillCardCommentary;
  packRoot: string;
  expanded: boolean;
  highlighted: boolean;
  posterMode?: boolean;
  onToggleExpand?: () => void;
  onJumpSkill: (slug: string) => void;
  onOpenFocus?: () => void;
}): React.ReactElement {
  const [copied, setCopied] = useState(false);
  const palette = CATEGORY_PALETTES[skill.category];
  const canOpen = isDesktop();

  const tagline = commentary?.tagline || skill.summary || skill.frontmatter.description || "";
  const whenToUse = commentary?.whenToUse || skill.frontmatter.description || skill.summary || "";
  const takeaways = commentary?.keyTakeaways ?? [];
  const watchOuts = useMemo(() => {
    const out: string[] = [];
    if (commentary?.watchOut) out.push(commentary.watchOut);
    for (const g of skill.guardrails) {
      if (!out.includes(g)) out.push(g);
    }
    return out.slice(0, posterMode ? 5 : 2);
  }, [commentary?.watchOut, posterMode, skill.guardrails]);

  const copyCommand = () => {
    const cmd = `/${skill.slug}`;
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(cmd).then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1400);
      });
    }
  };

  const hasDeepContent =
    skill.sections.length > 0 || skill.paragraphs.length > 1 || skill.codeBlocks.length > 0;

  return (
    <article
      id={`skill-card-${skill.slug}`}
      data-psq="skill-infograph-card"
      data-skill-slug={skill.slug}
      data-skill-category={skill.category}
      className={cn(
        "flex flex-col overflow-hidden rounded-2xl border bg-card text-card-foreground shadow-sm transition-all",
        highlighted
          ? "ring-2 ring-primary ring-offset-2 ring-offset-background"
          : "hover:border-foreground/20 hover:shadow-md",
        posterMode ? "mx-auto w-full max-w-xl" : "h-full",
      )}
    >
      {/* 1. Signature 5-swatch palette bar (social-media palette poster header) */}
      <div className="grid grid-cols-5" aria-hidden="true">
        {palette.swatches.map((hex, idx) => (
          <div
            key={hex}
            style={{ backgroundColor: hex }}
            title={`${palette.label} swatch ${idx + 1}: ${hex}`}
            className={cn(
              "relative transition-opacity",
              posterMode ? "h-9" : "h-3.5",
            )}
          >
            {posterMode ? (
              <span
                className={cn(
                  "absolute bottom-1 left-1.5 font-mono text-[9px] font-medium tracking-wider uppercase",
                  idx < 3 ? "text-white/85" : "text-slate-900/75",
                )}
              >
                {hex}
              </span>
            ) : null}
          </div>
        ))}
      </div>

      {/* 2. Poster Body: stacked mini-bento tiles inside a vertical column */}
      <div className={cn("flex flex-1 flex-col gap-2.5", posterMode ? "p-5" : "p-4")}>
        {/* Header block */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-medium",
                palette.pillClass,
              )}
            >
              <span
                className="size-1.5 rounded-full"
                style={{ backgroundColor: palette.accent }}
              />
              {palette.shortLabel}
            </span>
            {skill.kind === "principle" ? (
              <Badge variant="outline" className="text-[10px]">
                steering rule
              </Badge>
            ) : null}
            <Badge
              variant="outline"
              className="ml-auto font-mono text-[10px] text-muted-foreground"
            >
              {tierLabel(commentary?.tier ?? "deterministic")}
            </Badge>
          </div>

          <div className="flex items-start justify-between gap-2">
            <h3
              className={cn(
                "font-semibold tracking-tight text-foreground",
                posterMode ? "text-xl leading-snug" : "text-base leading-snug",
              )}
            >
              {skill.title}
            </h3>
            <button
              type="button"
              onClick={copyCommand}
              title={`Copy /${skill.slug}`}
              className="inline-flex shrink-0 items-center gap-1 rounded-md border bg-muted/60 px-2 py-0.5 font-mono text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              /{skill.slug}
              {copied ? (
                <Check className="size-3 text-emerald-500" />
              ) : (
                <Copy className="size-2.5 opacity-70" />
              )}
            </button>
          </div>

          {tagline ? (
            <p className="text-xs leading-relaxed text-muted-foreground">{tagline}</p>
          ) : null}
        </div>

        {/* Tile A: When to Reach For It */}
        <div className={cn("rounded-xl border p-3 space-y-2", palette.tintClass)}>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
              When to reach for it
            </span>
            {!posterMode && onOpenFocus ? (
              <button
                type="button"
                onClick={onOpenFocus}
                className="text-[10px] font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
              >
                Poster view
              </button>
            ) : null}
          </div>
          <p className="text-xs leading-relaxed text-foreground/90">{whenToUse}</p>
          {skill.triggers.length > 0 ? (
            <div className="flex flex-wrap gap-1 pt-0.5">
              {skill.triggers.map((trig) => (
                <span
                  key={trig}
                  className="rounded-md border border-border/70 bg-background/80 px-1.5 py-0.5 font-mono text-[10px] text-foreground/85"
                >
                  {trig}
                </span>
              ))}
            </div>
          ) : null}
        </div>

        {/* Tile B: 3-up Bento Spec Strip */}
        <div className="grid grid-cols-3 gap-1.5">
          <div className="rounded-xl border bg-muted/30 px-2.5 py-2">
            <div className="text-[10px] text-muted-foreground">Structure</div>
            <div className="mt-0.5 text-xs font-semibold tabular-nums">
              {skill.sections.length > 0
                ? `${skill.sections.length} ${skill.sections.length === 1 ? "section" : "sections"}`
                : `${Math.max(1, skill.paragraphs.length)} ${skill.paragraphs.length === 1 ? "note" : "notes"}`}
            </div>
          </div>
          <div className="rounded-xl border bg-muted/30 px-2.5 py-2">
            <div className="text-[10px] text-muted-foreground">Read time</div>
            <div className="mt-0.5 text-xs font-semibold tabular-nums">
              {readTimeLabel(skill.wordCount)}
            </div>
          </div>
          <div className="rounded-xl border bg-muted/30 px-2.5 py-2">
            <div className="text-[10px] text-muted-foreground">Invoke</div>
            <div className="mt-0.5 truncate text-xs font-semibold">
              {invocationLabel(skill.frontmatter.disableModelInvocation)}
            </div>
          </div>
        </div>

        {/* Tile C: Core Rules / Key Takeaways */}
        {takeaways.length > 0 ? (
          <div className="rounded-xl border bg-muted/20 p-3 space-y-2">
            <div className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
              Key rules &amp; steps
            </div>
            <ol className="space-y-1.5 text-xs leading-relaxed">
              {takeaways.map((item, idx) => (
                <li key={`${idx}-${item.slice(0, 24)}`} className="flex gap-2">
                  <span
                    className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full font-mono text-[10px] font-semibold text-white"
                    style={{ backgroundColor: palette.swatches[1] }}
                  >
                    {idx + 1}
                  </span>
                  <span className="text-foreground/90">{item}</span>
                </li>
              ))}
            </ol>
          </div>
        ) : null}

        {/* Tile D: Guardrails / Watch Out (only when explicitly grounded in doc) */}
        {watchOuts.length > 0 ? (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/[0.07] p-3 space-y-1.5 dark:bg-amber-500/[0.1]">
            <div className="flex items-center gap-1.5 text-[10px] font-semibold tracking-wider text-amber-800 uppercase dark:text-amber-300">
              <ShieldAlert className="size-3" />
              Watch out
            </div>
            <ul className="space-y-1 text-xs leading-relaxed text-foreground/90">
              {watchOuts.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </div>
        ) : null}

        {/* Expandable Full Breakdown (all sections, lead notes, and code/prompt snippets) */}
        {hasDeepContent ? (
          <div className="space-y-2">
            {!posterMode && onToggleExpand ? (
              <button
                type="button"
                data-psq="toggle-skill-breakdown"
                onClick={onToggleExpand}
                className="flex w-full items-center justify-between rounded-xl border border-dashed px-3 py-1.5 text-[11px] font-medium text-muted-foreground transition-colors hover:border-foreground/30 hover:bg-muted/40 hover:text-foreground"
              >
                <span>
                  {expanded
                    ? "Hide full breakdown"
                    : `Full breakdown (${skill.sections.length} section${skill.sections.length === 1 ? "" : "s"}${skill.codeBlocks.length > 0 ? ` · ${skill.codeBlocks.length} example${skill.codeBlocks.length === 1 ? "" : "s"}` : ""})`}
                </span>
                {expanded ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
              </button>
            ) : null}

            {expanded || posterMode ? (
              <div
                data-psq="skill-full-breakdown"
                className="space-y-2 rounded-xl border bg-background/70 p-3"
              >
                {skill.paragraphs.length > 1 ? (
                  <div className="space-y-1.5">
                    <div className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                      Full guidance
                    </div>
                    {skill.paragraphs.slice(1).map((p, idx) => (
                      <p key={idx} className="text-xs leading-relaxed text-foreground/85">
                        {p}
                      </p>
                    ))}
                  </div>
                ) : null}

                {skill.sections.map((sec) => (
                  <div
                    key={`${sec.line}-${sec.heading}`}
                    className="space-y-1 rounded-lg border bg-card/70 p-2.5"
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <h4 className="text-xs font-semibold text-foreground">{sec.heading}</h4>
                      <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                        L{sec.line}
                      </span>
                    </div>
                    {sec.excerpt && !sec.bullets.includes(sec.excerpt) ? (
                      <p className="text-[11px] leading-relaxed text-muted-foreground">
                        {sec.excerpt}
                      </p>
                    ) : null}
                    {sec.bullets.length > 0 ? (
                      <ul className="list-disc space-y-0.5 pl-4 text-[11px] leading-relaxed text-foreground/85">
                        {sec.bullets.map((b, idx) => (
                          <li key={idx}>{b}</li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                ))}

                {skill.codeBlocks.length > 0 ? (
                  <div className="space-y-1.5">
                    <div className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                      Examples &amp; prompts
                    </div>
                    {skill.codeBlocks.map((cb) => (
                      <pre
                        key={cb.line}
                        className="overflow-x-auto rounded-lg border bg-muted/60 p-2.5 font-mono text-[11px] leading-relaxed text-foreground/90"
                      >
                        <code>{cb.snippet}</code>
                      </pre>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Tile E: Connected Skills Graph Chips */}
        {skill.relatedSkills.length > 0 ? (
          <div className="rounded-xl border bg-muted/20 px-3 py-2 space-y-1.5">
            <div className="flex items-center gap-1 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
              <Link2 className="size-3" />
              Connected skills
            </div>
            <div className="flex flex-wrap gap-1">
              {skill.relatedSkills.map((rel) => (
                <button
                  key={rel}
                  type="button"
                  onClick={() => onJumpSkill(rel)}
                  className="rounded-md border bg-background px-1.5 py-0.5 font-mono text-[10px] text-foreground/85 transition-colors hover:border-primary/50 hover:text-primary"
                >
                  /{rel}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {/* Provenance Footer */}
        <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t pt-2.5 text-[10px] text-muted-foreground">
          {canOpen ? (
            <button
              type="button"
              onClick={() => void desktop()?.openInEditor(`${packRoot}/${skill.file}`, 1)}
              className="truncate font-mono hover:text-foreground hover:underline"
              title={`Open ${skill.file} in editor`}
            >
              {skill.file}
            </button>
          ) : (
            <span className="truncate font-mono" title={skill.file}>
              {skill.file}
            </span>
          )}
          <div className="flex shrink-0 items-center gap-1.5 font-mono">
            <span>{skill.categorySource}</span>
            <span className="opacity-40">·</span>
            <span title="Deterministic factHash">{skill.factHash.slice(0, 8)}</span>
          </div>
        </div>
      </div>
    </article>
  );
}

/**
 * Full Skill Infographs section (separate from Study flashcards).
 *
 * Renders extracted Markdown skill packs (`SKILL.md`) as vertical palette-style
 * bento info cards with grounded citations and optional verified LLM enrichment.
 */
export function Infographs(): React.ReactElement {
  const [packs, setPacks] = useState<SkillPackSummary[]>([]);
  const [activePackId, setActivePackId] = useState<string | null>(null);
  const [pack, setPack] = useState<SkillPack | null>(null);
  const [guide, setGuide] = useState<SkillPackGuideCache | null>(null);
  const [status, setStatus] = useState<InterpretJobStatus | null>(null);

  const [pathInput, setPathInput] = useState("");
  const [loadingPacks, setLoadingPacks] = useState(true);
  const [openingPack, setOpeningPack] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [category, setCategory] = useState<SkillCategory | "all">("all");
  const [query, setQuery] = useState("");
  const [layoutMode, setLayoutMode] = useState<"wall" | "poster" | "lesson">("wall");
  const [expandAll, setExpandAll] = useState(false);
  const [expandedSlugs, setExpandedSlugs] = useState<Record<string, boolean>>({});
  const [focusedSlug, setFocusedSlug] = useState<string | null>(null);
  const [highlightedSlug, setHighlightedSlug] = useState<string | null>(null);

  const refreshPacks = useCallback(async () => {
    setError(null);
    try {
      const res = await api.listSkillPacks();
      setPacks(res.packs);
      setActivePackId((cur) => {
        if (cur && res.packs.some((p) => p.id === cur)) return cur;
        return res.packs[0]?.id ?? null;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingPacks(false);
    }
  }, []);

  const loadPackDetail = useCallback(async (id: string) => {
    setError(null);
    try {
      const res = await api.getSkillPack(id);
      setPack(res.pack);
      setGuide(res.guide);
      setStatus(res.status);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void refreshPacks();
  }, [refreshPacks]);

  useEffect(() => {
    if (!activePackId) {
      setPack(null);
      setGuide(null);
      setStatus(null);
      return;
    }
    setCategory("all");
    setQuery("");
    setExpandedSlugs({});
    setFocusedSlug(null);
    void loadPackDetail(activePackId);
  }, [activePackId, loadPackDetail]);

  // Poll interpretation status while a background LLM upgrade is running
  useEffect(() => {
    if (!activePackId || status?.state !== "running") return;
    const timer = setInterval(() => {
      void (async () => {
        try {
          const st = await api.skillInterpretStatus(activePackId);
          setStatus(st.status);
          if (st.status.state !== "running") {
            await loadPackDetail(activePackId);
          }
        } catch {
          // ignore transient poll failures
        }
      })();
    }, 2000);
    return () => clearInterval(timer);
  }, [activePackId, loadPackDetail, status?.state]);

  const handleOpenPack = async (targetPath: string) => {
    const trimmed = targetPath.trim();
    if (!trimmed) return;
    setOpeningPack(true);
    setError(null);
    try {
      const res = await api.openSkillPack(trimmed);
      await refreshPacks();
      setActivePackId(res.pack.id);
      setPathInput("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setOpeningPack(false);
    }
  };

  const handleBrowse = async () => {
    const chosen = await desktop()?.pickFolder();
    if (chosen) void handleOpenPack(chosen);
  };

  const handleRefresh = async () => {
    if (!activePackId) return;
    setBusyAction(true);
    setError(null);
    try {
      const res = await api.refreshSkillPack(activePackId);
      setPack(res.pack);
      setGuide(res.guide);
      setStatus(res.status);
      await refreshPacks();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(false);
    }
  };

  const handleInterpret = async (cloudPolish = false) => {
    if (!activePackId) return;
    setBusyAction(true);
    setError(null);
    try {
      const res = await api.interpretSkillPack(activePackId, { cloudPolish });
      setGuide(res.guide);
      setStatus(res.status);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(false);
    }
  };

  const visibleSkills = useMemo(() => {
    if (!pack) return [];
    return filterSkillDocs(pack.skills, guide?.cards ?? {}, { category, query });
  }, [category, guide?.cards, pack, query]);

  // Keep focusedSlug synced to visibleSkills in poster mode
  const activePosterSkill = useMemo(() => {
    if (visibleSkills.length === 0) return null;
    if (focusedSlug) {
      const hit = visibleSkills.find((s) => s.slug === focusedSlug);
      if (hit) return hit;
    }
    return visibleSkills[0]!;
  }, [focusedSlug, visibleSkills]);

  const activePosterIndex = activePosterSkill
    ? visibleSkills.findIndex((s) => s.slug === activePosterSkill.slug)
    : -1;

  // Arrow-key navigation in Focus Poster mode
  useEffect(() => {
    if (layoutMode !== "poster" || visibleSkills.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (e.key === "ArrowRight" || e.key === "j") {
        e.preventDefault();
        const nextIdx = (Math.max(0, activePosterIndex) + 1) % visibleSkills.length;
        setFocusedSlug(visibleSkills[nextIdx]!.slug);
      } else if (e.key === "ArrowLeft" || e.key === "k") {
        e.preventDefault();
        const prevIdx =
          (Math.max(0, activePosterIndex) - 1 + visibleSkills.length) % visibleSkills.length;
        setFocusedSlug(visibleSkills[prevIdx]!.slug);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activePosterIndex, layoutMode, visibleSkills]);

  const jumpToSkill = useCallback(
    (slug: string) => {
      // Clear filters if the target skill isn't currently visible
      if (pack && !visibleSkills.some((s) => s.slug === slug)) {
        setCategory("all");
        setQuery("");
      }
      setFocusedSlug(slug);
      setHighlightedSlug(slug);
      setTimeout(() => setHighlightedSlug((cur) => (cur === slug ? null : cur)), 2200);
      if (layoutMode === "wall") {
        requestAnimationFrame(() => {
          document
            .getElementById(`skill-card-${slug}`)
            ?.scrollIntoView({ behavior: "smooth", block: "center" });
        });
      }
    },
    [layoutMode, pack, visibleSkills],
  );

  const toggleExpand = (slug: string) => {
    setExpandedSlugs((cur) => ({ ...cur, [slug]: !(cur[slug] ?? expandAll) }));
  };

  return (
    <div data-psq="infographs-section" className="space-y-4">
      {/* Top Bar: Skill pack loader + pack pills + metadata */}
      <Card className="py-3.5">
        <CardContent className="space-y-3 px-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="mr-2">
              <div className="text-sm font-semibold tracking-tight">Skill Infographs</div>
              <div className="text-[11px] text-muted-foreground">
                Vertical bento reference cards extracted deterministically from SKILL.md docs
              </div>
            </div>

            <div className="ml-auto flex flex-1 flex-wrap items-center justify-end gap-2">
              {isDesktop() ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleBrowse()}
                  disabled={openingPack}
                >
                  <FolderOpen className="size-3.5" />
                  Open pack
                </Button>
              ) : null}
              <Input
                data-psq="skill-pack-input"
                value={pathInput}
                onChange={(e) => setPathInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleOpenPack(pathInput);
                }}
                placeholder="/path/to/skill-pack (e.g. ~/.gemini/config/plugins/pstack)"
                className="h-8 max-w-md font-mono text-xs"
                spellCheck={false}
              />
              <Button
                size="sm"
                data-psq="load-skill-pack"
                onClick={() => void handleOpenPack(pathInput)}
                disabled={openingPack || !pathInput.trim()}
              >
                {openingPack ? <Loader2 className="size-3.5 animate-spin" /> : null}
                Load pack
              </Button>
            </div>
          </div>

          {packs.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 border-t pt-2.5">
              {packs.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  data-psq="skill-pack-pill"
                  onClick={() => setActivePackId(p.id)}
                  className={cn(
                    "group flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs transition-colors",
                    p.id === activePackId
                      ? "bg-accent font-medium text-accent-foreground"
                      : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                  )}
                >
                  <span>{p.name}</span>
                  <span className="tabular-nums opacity-60">{p.skillCount}</span>
                  <X
                    className="size-3 opacity-0 transition-opacity group-hover:opacity-60 hover:!opacity-100"
                    onClick={(e) => {
                      e.stopPropagation();
                      void api.closeSkillPack(p.id).then(() => {
                        if (activePackId === p.id) setActivePackId(null);
                        return refreshPacks();
                      });
                    }}
                  />
                </button>
              ))}

              {pack ? (
                <div className="ml-auto flex flex-wrap items-center gap-1.5">
                  {guide ? (
                    <Badge variant="outline" className="font-mono text-[10px]">
                      {guide.stats.llmItems}/{guide.stats.totalItems} AI-enhanced
                    </Badge>
                  ) : null}
                  {status?.tierConfigured === "deterministic" ? (
                    <Badge variant="outline" className="text-[10px] text-muted-foreground">
                      deterministic mode
                    </Badge>
                  ) : null}
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 px-2 text-xs"
                    disabled={busyAction}
                    onClick={() => void handleRefresh()}
                    title="Re-read SKILL.md files from disk"
                  >
                    <RefreshCw className={cn("size-3", busyAction && "animate-spin")} />
                    Refresh
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="h-7 px-2.5 text-xs"
                    disabled={busyAction || status?.state === "running"}
                    onClick={() => void handleInterpret(false)}
                    title={
                      status?.tierConfigured === "deterministic"
                        ? "Runs verified deterministic baseline (set PSQ_INTERPRET_URL for local/cloud LLM polish)"
                        : "Upgrade cards with verified LLM commentary"
                    }
                  >
                    <Sparkles className="size-3" />
                    {status?.state === "running"
                      ? `Polishing ${status.completed}/${status.total}`
                      : "Enhance cards"}
                  </Button>
                  {status?.cloudAllowed ? (
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7 px-2 text-xs"
                      disabled={busyAction || status.state === "running"}
                      onClick={() => void handleInterpret(true)}
                    >
                      Cloud polish
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </CardContent>
      </Card>

      {error ? (
        <Card className="border-destructive/40" data-psq="infographs-error">
          <CardContent className="flex items-center justify-between gap-3 py-3 text-xs text-destructive">
            <span>{error}</span>
            <Button variant="ghost" size="sm" onClick={() => setError(null)}>
              Dismiss
            </Button>
          </CardContent>
        </Card>
      ) : null}

      {loadingPacks ? (
        <Card className="py-10 text-center">
          <CardContent className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" />
            Discovering skill packs…
          </CardContent>
        </Card>
      ) : !pack ? (
        <Card className="mx-auto mt-8 max-w-xl">
          <CardHeader>
            <CardTitle className="text-base">Point Infographs at a skill pack</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5 text-xs leading-relaxed text-muted-foreground">
            <p>
              Give psq any directory containing <code className="font-mono">SKILL.md</code> files
              (such as <code className="font-mono">~/.gemini/config/plugins/pstack</code> or a
              project&apos;s <code className="font-mono">.agents/skills</code> folder).
            </p>
            <p>
              psq extracts frontmatter, triggers, sections, guardrails, and cross-references
              deterministically into vertical palette-bento cards you can read now — kept cleanly
              separate from spaced-repetition flashcards.
            </p>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Filter, Category Palette Bar & Layout Controls */}
          <div className="flex flex-wrap items-center gap-2">
            <div
              data-psq="skill-category-filters"
              className="flex flex-wrap items-center gap-1"
              role="group"
              aria-label="Filter by category"
            >
              <Button
                variant={category === "all" ? "secondary" : "ghost"}
                size="sm"
                className="h-7 px-2.5 text-xs"
                onClick={() => setCategory("all")}
              >
                All
                <span className="ml-1 font-mono text-[10px] opacity-70">
                  {pack.skills.length}
                </span>
              </Button>
              {pack.categories.map((c) => {
                const pal = CATEGORY_PALETTES[c.category];
                return (
                  <Button
                    key={c.category}
                    variant={category === c.category ? "secondary" : "ghost"}
                    size="sm"
                    data-psq={`cat-${c.category}`}
                    className="h-7 gap-1.5 px-2.5 text-xs"
                    onClick={() => setCategory(c.category)}
                  >
                    <span
                      className="size-2 rounded-full"
                      style={{ backgroundColor: pal.accent }}
                    />
                    {pal.shortLabel}
                    <span className="font-mono text-[10px] opacity-70">{c.count}</span>
                  </Button>
                );
              })}
            </div>

            <div className="ml-auto flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute top-2 left-2.5 size-3.5 text-muted-foreground" />
                <Input
                  data-psq="skill-search-input"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filter skills, triggers, rules…"
                  className="h-7 w-56 pl-8 text-xs"
                />
              </div>

              {layoutMode === "wall" ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 px-2.5 text-xs"
                  onClick={() => {
                    const next = !expandAll;
                    setExpandAll(next);
                    setExpandedSlugs({});
                  }}
                >
                  {expandAll ? "Compact cards" : "Expand all"}
                </Button>
              ) : null}

              <div
                role="group"
                aria-label="Infograph layout"
                className="flex items-center rounded-md border bg-muted/40 p-0.5"
              >
                <Button
                  variant={layoutMode === "wall" ? "secondary" : "ghost"}
                  size="sm"
                  data-psq="layout-wall"
                  className="h-6 gap-1 px-2 text-[11px]"
                  onClick={() => setLayoutMode("wall")}
                >
                  <LayoutGrid className="size-3" />
                  Bento wall
                </Button>
                <Button
                  variant={layoutMode === "poster" ? "secondary" : "ghost"}
                  size="sm"
                  data-psq="layout-poster"
                  className="h-6 gap-1 px-2 text-[11px]"
                  onClick={() => setLayoutMode("poster")}
                >
                  <PanelLeft className="size-3" />
                  Focus poster
                </Button>
                <Button
                  variant={layoutMode === "lesson" ? "secondary" : "ghost"}
                  size="sm"
                  data-psq="layout-lesson"
                  className="h-6 gap-1 px-2 text-[11px]"
                  onClick={() => setLayoutMode("lesson")}
                >
                  <GraduationCap className="size-3" />
                  Lesson plan
                </Button>
              </div>
            </div>
          </div>

          {/* Warnings strip (only if extractor flagged missing frontmatter / broken links) */}
          {pack.warnings.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/[0.06] px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
              <AlertTriangle className="size-3.5 shrink-0" />
              <span>
                {pack.warnings.length} extraction warning{pack.warnings.length === 1 ? "" : "s"} in{" "}
                <span className="font-mono">{pack.name}</span>: {pack.warnings[0]!.text}
              </span>
            </div>
          ) : null}

          {/* Empty filter match */}
          {layoutMode === "lesson" ? (
            <SkillLessonPlan packId={pack.id} packName={pack.name} />
          ) : visibleSkills.length === 0 ? (
            <Card className="py-10 text-center">
              <CardContent className="space-y-2 text-xs text-muted-foreground">
                <p>No skills matched your current filter.</p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setCategory("all");
                    setQuery("");
                  }}
                >
                  Reset filters
                </Button>
              </CardContent>
            </Card>
          ) : layoutMode === "wall" ? (
            /* Vertical Bento Wall */
            <div
              data-psq="skill-bento-wall"
              className="grid grid-cols-1 items-start gap-4 md:grid-cols-2 xl:grid-cols-3"
            >
              {visibleSkills.map((skill) => (
                <BentoPosterCard
                  key={skill.slug}
                  skill={skill}
                  commentary={guide?.cards[skill.slug]}
                  packRoot={pack.root}
                  expanded={expandedSlugs[skill.slug] ?? expandAll}
                  highlighted={highlightedSlug === skill.slug}
                  onToggleExpand={() => toggleExpand(skill.slug)}
                  onJumpSkill={jumpToSkill}
                  onOpenFocus={() => {
                    setFocusedSlug(skill.slug);
                    setLayoutMode("poster");
                  }}
                />
              ))}
            </div>
          ) : (
            /* Focus Poster Mode: index rail + oversized vertical palette bento column */
            <div
              data-psq="skill-focus-poster"
              className="grid grid-cols-1 gap-4 lg:grid-cols-[17rem_minmax(0,1fr)]"
            >
              <aside className="rounded-2xl border bg-card p-2 lg:sticky lg:top-20 lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto">
                <div className="px-2 py-1.5 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                  {visibleSkills.length} card{visibleSkills.length === 1 ? "" : "s"} · ← / → to
                  step
                </div>
                <ul className="space-y-0.5">
                  {visibleSkills.map((s) => {
                    const pal = CATEGORY_PALETTES[s.category];
                    const active = activePosterSkill?.slug === s.slug;
                    return (
                      <li key={s.slug}>
                        <button
                          type="button"
                          onClick={() => setFocusedSlug(s.slug)}
                          className={cn(
                            "flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left transition-colors",
                            active
                              ? "bg-accent text-accent-foreground"
                              : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                          )}
                        >
                          <span
                            className="mt-1.5 size-2 shrink-0 rounded-full"
                            style={{ backgroundColor: pal.accent }}
                          />
                          <span className="min-w-0 flex-1">
                            <span className={cn("block truncate text-xs", active && "font-medium")}>
                              {s.title}
                            </span>
                            <span className="block truncate font-mono text-[10px] opacity-60">
                              /{s.slug}
                            </span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </aside>

              <div className="space-y-3">
                <div className="mx-auto flex max-w-xl items-center justify-between gap-2 text-xs text-muted-foreground">
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 gap-1 px-2.5 text-xs"
                    disabled={visibleSkills.length <= 1}
                    onClick={() => {
                      const prevIdx =
                        (Math.max(0, activePosterIndex) - 1 + visibleSkills.length) %
                        visibleSkills.length;
                      setFocusedSlug(visibleSkills[prevIdx]!.slug);
                    }}
                  >
                    <ArrowLeft className="size-3" />
                    Prev
                  </Button>
                  <span className="font-mono text-[11px] tabular-nums">
                    {activePosterIndex + 1} / {visibleSkills.length}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 gap-1 px-2.5 text-xs"
                    disabled={visibleSkills.length <= 1}
                    onClick={() => {
                      const nextIdx = (Math.max(0, activePosterIndex) + 1) % visibleSkills.length;
                      setFocusedSlug(visibleSkills[nextIdx]!.slug);
                    }}
                  >
                    Next
                    <ArrowRight className="size-3" />
                  </Button>
                </div>

                {activePosterSkill ? (
                  <BentoPosterCard
                    skill={activePosterSkill}
                    commentary={guide?.cards[activePosterSkill.slug]}
                    packRoot={pack.root}
                    expanded
                    posterMode
                    highlighted={highlightedSlug === activePosterSkill.slug}
                    onJumpSkill={jumpToSkill}
                  />
                ) : null}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
