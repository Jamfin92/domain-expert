import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  ListFilter,
  RotateCw,
  Search,
  Sparkles,
  XCircle,
} from "lucide-react";
import {
  api,
  type CardGloss,
  type DeckSummary,
  type NextStudyCard,
  type PracticeCardFraming,
  type Section,
  type StudyCardWithProgress,
} from "@/lib/api";
import { desktop, isDesktop } from "@/lib/desktop";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

interface Props {
  repoId: string;
  repoPath: string;
  onSelectEntity?: (name: string) => void;
}

const SECTION_LABEL: Record<string, string> = {
  entity: "Entities",
  ds: "Data structures",
  client: "Clients",
};

const RATING_STYLE: Record<1 | 2 | 3 | 4, string> = {
  1: "border-destructive/40 hover:bg-destructive/10 text-destructive",
  2: "border-[var(--warning)]/40 hover:bg-[var(--warning)]/10",
  3: "border-primary/40 hover:bg-primary/10",
  4: "border-emerald-500/40 hover:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
};

/**
 * Keyboard-first Anki / FSRS-5 spaced-repetition viewer (M3).
 *
 * Modes:
 *  - Flashcard: prompt -> Space to reveal canonical answer + rationale -> 1-4 FSRS rate
 *  - Verified: answer deterministically via server `grade()` -> suggested rating -> 1-4 rate
 */
export function Study({ repoId, repoPath, onSelectEntity }: Props): React.ReactElement {
  const [section, setSection] = useState<Section | undefined>(undefined);
  const [mode, setMode] = useState<"flashcard" | "verified">("flashcard");
  const [view, setView] = useState<"study" | "browser">("study");

  const [summary, setSummary] = useState<DeckSummary | null>(null);
  const [nextCard, setNextCard] = useState<NextStudyCard | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [given, setGiven] = useState("");
  const [verifiedResult, setVerifiedResult] = useState<{
    correct: boolean;
    detail: string;
    suggestedRating: 1 | 2 | 3 | 4;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Card browser state
  const [browserCards, setBrowserCards] = useState<StudyCardWithProgress[]>([]);
  const [browserQuery, setBrowserQuery] = useState("");
  const [browserState, setBrowserState] = useState<string>("all");
  // M4 companion plain-English glosses from cached Guide
  const [glosses, setGlosses] = useState<Record<string, CardGloss>>({});
  const [showGloss, setShowGloss] = useState(true);
  // M6 stack-aware abstract practice framing
  const [practiceCards, setPracticeCards] = useState<Record<string, PracticeCardFraming>>({});
  const [practiceMode, setPracticeMode] = useState(true);

  const loadDeck = useCallback(async () => {
    setError(null);
    try {
      const data = await api.deck(repoId, { section });
      setSummary(data.summary);
      setNextCard(data.nextCard);
      setRevealed(false);
      setGiven("");
      setVerifiedResult(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [repoId, section]);

  const loadBrowser = useCallback(async () => {
    setError(null);
    try {
      const data = await api.deckCards(repoId, {
        section,
        state: browserState === "all" ? undefined : browserState,
        q: browserQuery.trim() || undefined,
      });
      setBrowserCards(data.cards);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [repoId, section, browserState, browserQuery]);

  useEffect(() => {
    void loadDeck();
  }, [loadDeck]);

  useEffect(() => {
    let cancelled = false;
    void api
      .guide(repoId)
      .then((res) => {
        if (!cancelled) setGlosses(res.guide.cardGlosses ?? {});
      })
      .catch(() => {
        if (!cancelled) setGlosses({});
      });
    void api
      .repoPractice(repoId)
      .then((res) => {
        if (!cancelled) setPracticeCards(res.practice.cards ?? {});
      })
      .catch(() => {
        if (!cancelled) setPracticeCards({});
      });
    return () => {
      cancelled = true;
    };
  }, [repoId]);

  useEffect(() => {
    if (view === "browser") void loadBrowser();
  }, [view, loadBrowser]);

  const handleRate = useCallback(
    async (rating: 1 | 2 | 3 | 4) => {
      if (!nextCard || busy) return;
      setBusy(true);
      setError(null);
      try {
        const res = await api.reviewDeckCard(repoId, {
          cardId: nextCard.card.id,
          rating,
          section,
        });
        setSummary(res.summary);
        setNextCard(res.nextCard);
        setRevealed(false);
        setGiven("");
        setVerifiedResult(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [busy, nextCard, repoId, section],
  );

  const handleVerify = useCallback(async () => {
    if (!nextCard || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.checkDeckCard(repoId, nextCard.card.id, given);
      setVerifiedResult({
        correct: res.result.correct,
        detail: res.result.detail,
        suggestedRating: res.suggestedRating,
      });
      setRevealed(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [busy, given, nextCard, repoId]);

  const handleSuspend = useCallback(
    async (cardId: string, suspended: boolean) => {
      if (busy) return;
      setBusy(true);
      setError(null);
      try {
        const res = await api.suspendDeckCard(repoId, { cardId, suspended, section });
        setSummary(res.summary);
        setNextCard(res.nextCard);
        if (view === "study") {
          setRevealed(false);
          setGiven("");
          setVerifiedResult(null);
        } else {
          await loadBrowser();
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [busy, loadBrowser, repoId, section, view],
  );

  // Keyboard shortcuts: Space reveal, 1-4 rate, S suspend, B toggle browser, M toggle mode
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName ?? "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === "b" || e.key === "B") {
        e.preventDefault();
        setView((v) => (v === "study" ? "browser" : "study"));
        return;
      }
      if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        setMode((m) => (m === "flashcard" ? "verified" : "flashcard"));
        return;
      }
      if (view !== "study" || !nextCard || busy) return;

      if (e.code === "Space" && !revealed) {
        e.preventDefault();
        setRevealed(true);
        return;
      }
      if (revealed && (e.key === "1" || e.key === "2" || e.key === "3" || e.key === "4")) {
        e.preventDefault();
        void handleRate(Number(e.key) as 1 | 2 | 3 | 4);
        return;
      }
      if (e.key === "s" || e.key === "S") {
        e.preventDefault();
        void handleSuspend(nextCard.card.id, true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy, handleRate, handleSuspend, nextCard, revealed, view]);

  const sections = Object.keys(summary?.bySection ?? {}) as Section[];
  const canOpen = isDesktop();

  return (
    <div data-psq="study-view" className="space-y-4">
      {/* Top control & counter strip */}
      <Card className="gap-3 py-3">
        <CardContent className="flex flex-wrap items-center gap-2 px-4">
          <div className="mr-auto flex flex-wrap items-center gap-1.5 text-xs">
            <Badge variant="secondary" className="tabular-nums">
              Due: {summary?.due ?? 0}
            </Badge>
            <Badge variant="outline" className="tabular-nums">
              New: {summary?.newCount ?? 0}
            </Badge>
            <Badge variant="outline" className="tabular-nums">
              Learning: {summary?.learning ?? 0}
            </Badge>
            {(summary?.drifted ?? 0) > 0 ? (
              <Badge variant="outline" className="border-[var(--warning)]/50 text-[var(--warning)] tabular-nums">
                Drifted: {summary?.drifted}
              </Badge>
            ) : null}
            <Badge variant="outline" className="tabular-nums">
              Mastered: {summary?.mastered ?? 0}
            </Badge>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="sm"
              variant={practiceMode ? "secondary" : "ghost"}
              className="h-7 px-2 text-xs"
              data-psq="study-toggle-practice"
              onClick={() => setPracticeMode((v) => !v)}
              title="Switch between stack-aware abstract practice wording and raw 1:1 entity wording"
            >
              <BookOpen className="mr-1 size-3" />
              {practiceMode ? "Abstract practice" : "Raw 1:1"}
            </Button>

            <Button
              size="sm"
              variant={mode === "flashcard" ? "secondary" : "ghost"}
              className="h-7 px-2 text-xs"
              onClick={() => setMode(mode === "flashcard" ? "verified" : "flashcard")}
              title="Toggle flashcard vs verified answer mode (M)"
            >
              <Sparkles className="mr-1 size-3" />
              {mode === "flashcard" ? "Flashcard" : "Verified"}
            </Button>

            <Button
              size="sm"
              variant={view === "browser" ? "secondary" : "ghost"}
              className="h-7 px-2 text-xs"
              data-psq="study-toggle-browser"
              onClick={() => setView((v) => (v === "study" ? "browser" : "study"))}
              title="Toggle card browser (B)"
            >
              <ListFilter className="mr-1 size-3" />
              {view === "browser" ? "Back to Study" : `Browse (${summary?.total ?? 0})`}
            </Button>

            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2 text-xs"
              onClick={() => void api.exportDeck(repoId, "tsv", { section })}
            >
              <Download className="mr-1 size-3" />
              TSV
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2 text-xs"
              onClick={() => void api.exportDeck(repoId, "apkg", { section })}
            >
              <Download className="mr-1 size-3" />
              .apkg
            </Button>
          </div>
        </CardContent>

        {sections.length > 1 ? (
          <CardContent className="flex flex-wrap items-center gap-1.5 border-t px-4 pt-2.5">
            <span className="mr-1 text-[11px] text-muted-foreground">Deck:</span>
            <Button
              size="sm"
              variant={section === undefined ? "secondary" : "ghost"}
              className="h-6 px-2 text-[11px]"
              onClick={() => setSection(undefined)}
            >
              All ({summary?.total ?? 0})
            </Button>
            {sections.map((s) => {
              const info = summary?.bySection[s];
              return (
                <Button
                  key={s}
                  size="sm"
                  variant={section === s ? "secondary" : "ghost"}
                  className="h-6 px-2 text-[11px]"
                  onClick={() => setSection(s)}
                >
                  {SECTION_LABEL[s] ?? s} ({info ? info.due + info.newCount : 0})
                </Button>
              );
            })}
          </CardContent>
        ) : null}
      </Card>

      {error ? (
        <Card className="border-destructive/40 py-3">
          <CardContent className="px-4 text-xs text-destructive">{error}</CardContent>
        </Card>
      ) : null}

      {view === "study" ? (
        nextCard ? (
          <Card data-psq="study-card" className="gap-4 py-5">
            <CardHeader className="px-6">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="outline" className="text-[10px]">
                  {SECTION_LABEL[nextCard.card.section] ?? nextCard.card.section}
                </Badge>
                <Badge variant="outline" className="font-mono text-[10px]">
                  {nextCard.card.kind}
                </Badge>
                {nextCard.card.subjects.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => onSelectEntity?.(s)}
                    className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-[10px] hover:underline"
                  >
                    {s}
                  </button>
                ))}
                {nextCard.drifted ? (
                  <Badge variant="outline" className="border-[var(--warning)]/60 text-[var(--warning)] text-[10px]">
                    <AlertTriangle className="mr-1 size-3" />
                    Changed in repo
                  </Badge>
                ) : null}
                <span className="ml-auto font-mono text-[11px] text-muted-foreground">
                  {nextCard.progress.state}
                  {nextCard.progress.reps > 0
                    ? ` · ${nextCard.progress.reps} reps · S=${nextCard.progress.stability.toFixed(1)}d`
                    : ""}
                </span>
              </div>
              {(() => {
                const framing = practiceMode ? practiceCards[nextCard.card.id] : undefined;
                return (
                  <>
                    {framing ? (
                      <div
                        data-psq="study-practice-concept"
                        className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]"
                      >
                        <Badge variant="secondary" className="font-normal text-[10px]">
                          {framing.practiceConcept}
                        </Badge>
                        <span className="font-mono text-[10px] text-muted-foreground">
                          {framing.languageContext}
                        </span>
                      </div>
                    ) : null}
                    <CardTitle className="mt-2 text-base font-medium leading-relaxed whitespace-pre-wrap">
                      {framing ? framing.framedPrompt : nextCard.card.prompt}
                    </CardTitle>
                    {framing?.conceptHint && !revealed ? (
                      <p className="mt-1 text-xs text-muted-foreground">
                        Focus: {framing.conceptHint}
                      </p>
                    ) : null}
                  </>
                );
              })()}
            </CardHeader>

            <CardContent className="space-y-4 px-6">
              {/* Verified Recall input before revealing */}
              {mode === "verified" && !revealed ? (
                <div className="space-y-2.5 rounded-xl border bg-muted/30 p-3.5">
                  {nextCard.card.gradeMode === "choice" && nextCard.card.choices ? (
                    <div className="grid gap-1.5">
                      {nextCard.card.choices.map((c, idx) => (
                        <button
                          key={`${idx}-${c}`}
                          type="button"
                          onClick={() => setGiven(c)}
                          className={cn(
                            "rounded-lg border px-3 py-2 text-left text-xs transition-colors",
                            given === c
                              ? "border-primary bg-primary/10 font-medium"
                              : "bg-background hover:bg-muted",
                          )}
                        >
                          <span className="mr-2 font-mono text-muted-foreground">{idx + 1}.</span>
                          {c}
                        </button>
                      ))}
                    </div>
                  ) : nextCard.card.gradeMode === "exec" ? (
                    <textarea
                      value={given}
                      onChange={(e) => setGiven(e.target.value)}
                      rows={3}
                      placeholder={nextCard.card.sqlTemplate ?? "Write SQL query…"}
                      className="w-full rounded-lg border bg-background p-2.5 font-mono text-xs"
                    />
                  ) : (
                    <input
                      type="text"
                      value={given}
                      onChange={(e) => setGiven(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && given.trim()) void handleVerify();
                      }}
                      placeholder="Type your answer…"
                      className="w-full rounded-lg border bg-background px-3 py-2 text-xs"
                    />
                  )}
                  <div className="flex items-center gap-2">
                    <Button size="sm" disabled={busy || given.trim() === ""} onClick={() => void handleVerify()}>
                      Verify answer
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setRevealed(true)}>
                      Reveal without grading
                    </Button>
                  </div>
                </div>
              ) : null}

              {/* Flashcard Reveal CTA */}
              {!revealed && mode === "flashcard" ? (
                <div className="flex items-center justify-between gap-2 pt-2">
                  <Button
                    data-psq="study-reveal"
                    onClick={() => setRevealed(true)}
                    className="gap-2"
                  >
                    <Eye className="size-4" />
                    Show answer
                    <kbd className="rounded bg-primary-foreground/15 px-1.5 py-0.5 font-mono text-[10px]">
                      Space
                    </kbd>
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-xs text-muted-foreground"
                    disabled={busy}
                    onClick={() => void handleSuspend(nextCard.card.id, true)}
                  >
                    <EyeOff className="mr-1 size-3.5" />
                    Suspend (S)
                  </Button>
                </div>
              ) : null}

              {/* Revealed Back + FSRS Rating Bar */}
              {revealed ? (
                <div data-psq="study-back" className="space-y-4 border-t pt-4">
                  {verifiedResult ? (
                    <div
                      className={cn(
                        "flex items-start gap-2 rounded-lg border p-2.5 text-xs",
                        verifiedResult.correct
                          ? "border-emerald-500/40 bg-emerald-500/5 text-emerald-700 dark:text-emerald-400"
                          : "border-destructive/40 bg-destructive/5 text-destructive",
                      )}
                    >
                      {verifiedResult.correct ? (
                        <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
                      ) : (
                        <XCircle className="mt-0.5 size-4 shrink-0" />
                      )}
                      <div>
                        <div className="font-semibold">
                          {verifiedResult.correct ? "Verified correct" : "Not quite"}
                        </div>
                        <div className="text-muted-foreground">{verifiedResult.detail}</div>
                      </div>
                    </div>
                  ) : null}

                  <div className="space-y-1.5">
                    <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                      Answer
                    </div>
                    <div className="rounded-xl border bg-muted/40 p-3 font-mono text-sm font-medium whitespace-pre-wrap">
                      {nextCard.card.canonicalAnswer}
                    </div>
                  </div>

                  {practiceMode && practiceCards[nextCard.card.id] ? (
                    <div
                      data-psq="study-practice-takeaway"
                      className="space-y-1.5 rounded-xl border border-primary/20 bg-primary/5 p-3 text-xs"
                    >
                      <div className="text-[11px] font-medium uppercase tracking-wider text-primary">
                        Best-practice takeaway ({practiceCards[nextCard.card.id]!.languageContext})
                      </div>
                      <p className="leading-relaxed text-foreground">
                        {practiceCards[nextCard.card.id]!.teachingTakeaway}
                      </p>
                      <p className="font-mono text-[10px] text-muted-foreground">
                        1:1 extract: {nextCard.card.prompt}
                      </p>
                    </div>
                  ) : null}

                  {nextCard.card.rationale ? (
                    <div className="space-y-1">
                      <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                        Deterministic rationale
                      </div>
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        {nextCard.card.rationale}
                      </p>
                    </div>
                  ) : null}

                  {glosses[nextCard.card.id] ? (
                    <div
                      data-psq="study-gloss"
                      className="rounded-xl border border-dashed bg-muted/20 p-3 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setShowGloss((v) => !v)}
                          className="flex items-center gap-1.5 font-medium text-foreground"
                        >
                          <Sparkles className="size-3.5 text-muted-foreground" />
                          Plain-English Note
                          <span className="text-[10px] text-muted-foreground">
                            ({showGloss ? "hide" : "show"})
                          </span>
                        </button>
                        <Badge variant="outline" className="font-mono text-[10px]">
                          {glosses[nextCard.card.id]!.tier} · verified
                        </Badge>
                      </div>
                      {showGloss ? (
                        <div className="mt-2 space-y-1.5 leading-relaxed text-muted-foreground">
                          <p>{glosses[nextCard.card.id]!.whyItMatters}</p>
                          {glosses[nextCard.card.id]!.mnemonic ? (
                            <p className="font-medium text-foreground">
                              Memory hook: {glosses[nextCard.card.id]!.mnemonic}
                            </p>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {nextCard.card.citation ? (
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>Source:</span>
                      {canOpen ? (
                        <button
                          type="button"
                          className="font-mono underline-offset-2 hover:underline"
                          onClick={() => void desktop()?.openInEditor(`${repoPath}/${nextCard.card.citation}`, 1)}
                        >
                          {nextCard.card.citation}
                        </button>
                      ) : (
                        <span className="font-mono">{nextCard.card.citation}</span>
                      )}
                    </div>
                  ) : null}

                  {/* 4 FSRS rating buttons */}
                  <div className="grid grid-cols-2 gap-2 pt-2 sm:grid-cols-4">
                    {nextCard.previews.map((p) => {
                      const suggested = verifiedResult?.suggestedRating === p.rating;
                      return (
                        <button
                          key={p.rating}
                          type="button"
                          disabled={busy}
                          data-psq={`study-rate-${p.rating}`}
                          onClick={() => void handleRate(p.rating)}
                          className={cn(
                            "flex flex-col items-center gap-0.5 rounded-xl border px-3 py-2.5 transition-colors disabled:opacity-50",
                            RATING_STYLE[p.rating],
                            suggested && "ring-2 ring-primary/40",
                          )}
                        >
                          <span className="flex items-center gap-1.5 text-xs font-semibold">
                            <kbd className="rounded bg-muted px-1 font-mono text-[10px] text-muted-foreground">
                              {p.rating}
                            </kbd>
                            {p.label}
                          </span>
                          <span className="font-mono text-[11px] text-muted-foreground">
                            {p.intervalText}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                    <span>Keys: 1–4 rate · S suspend · B browse · M mode</span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSuspend(nextCard.card.id, true)}
                      className="hover:underline"
                    >
                      Suspend card
                    </button>
                  </div>
                </div>
              ) : null}
            </CardContent>
          </Card>
        ) : (
          <Card className="py-10 text-center">
            <CardContent className="space-y-3 px-6">
              <BookOpen className="mx-auto size-8 text-muted-foreground" />
              <div className="text-base font-medium">All caught up in this deck!</div>
              <p className="text-xs text-muted-foreground">
                No due or unseen cards match the current filter. Browse cards, clear the section filter, or export your
                deck to Anki.
              </p>
              <div className="flex justify-center gap-2 pt-1">
                {section !== undefined ? (
                  <Button size="sm" variant="outline" onClick={() => setSection(undefined)}>
                    Show all sections
                  </Button>
                ) : null}
                <Button size="sm" variant="secondary" onClick={() => setView("browser")}>
                  Open card browser
                </Button>
                <Button size="sm" variant="ghost" onClick={() => void loadDeck()}>
                  <RotateCw className="mr-1 size-3.5" />
                  Refresh
                </Button>
              </div>
            </CardContent>
          </Card>
        )
      ) : (
        /* Card Browser Sub-View */
        <Card data-psq="study-browser" className="gap-3 py-4">
          <CardHeader className="flex flex-row flex-wrap items-center gap-2 px-4">
            <div className="relative flex-1 min-w-48">
              <Search className="pointer-events-none absolute top-2 left-2.5 size-3.5 text-muted-foreground" />
              <input
                type="search"
                value={browserQuery}
                onChange={(e) => setBrowserQuery(e.target.value)}
                placeholder="Search prompts, answers, entities…"
                className="h-8 w-full rounded-lg border bg-background pr-3 pl-8 text-xs"
              />
            </div>
            <select
              value={browserState}
              onChange={(e) => setBrowserState(e.target.value)}
              className="h-8 rounded-lg border bg-background px-2 text-xs"
            >
              <option value="all">All states</option>
              <option value="due">Due</option>
              <option value="new">New</option>
              <option value="learning">Learning</option>
              <option value="review">Review</option>
              <option value="drifted">Drifted</option>
              <option value="suspended">Suspended</option>
            </select>
          </CardHeader>
          <CardContent className="max-h-[58vh] divide-y overflow-y-auto px-4">
            {browserCards.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">No matching cards.</p>
            ) : (
              browserCards.map((item) => (
                <div key={item.card.id} className="flex items-start justify-between gap-3 py-2.5 text-xs">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant="outline" className="font-mono text-[10px]">
                        {item.card.section}/{item.card.kind}
                      </Badge>
                      <Badge variant="secondary" className="font-mono text-[10px]">
                        {item.progress.suspended ? "suspended" : item.drifted ? "drifted" : item.progress.state}
                      </Badge>
                      {item.progress.reps > 0 ? (
                        <span className="font-mono text-[10px] text-muted-foreground">
                          {item.progress.reps} reps · S={item.progress.stability.toFixed(1)}d
                        </span>
                      ) : null}
                    </div>
                    <p className="font-medium leading-snug">{item.card.prompt}</p>
                    <p className="truncate font-mono text-[11px] text-muted-foreground">
                      → {item.card.canonicalAnswer}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 shrink-0 px-2 text-[11px]"
                    disabled={busy}
                    onClick={() => void handleSuspend(item.card.id, !item.progress.suspended)}
                  >
                    {item.progress.suspended ? "Resume" : "Suspend"}
                  </Button>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
