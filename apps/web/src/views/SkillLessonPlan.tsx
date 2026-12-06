import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  GraduationCap,
  XCircle,
} from "lucide-react";
import {
  api,
  type DeckSummary,
  type LessonPacing,
  type NextStudyCard,
  type PracticeCardFraming,
} from "@/lib/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

const RATING_STYLE: Record<1 | 2 | 3 | 4, string> = {
  1: "border-destructive/40 hover:bg-destructive/10 text-destructive",
  2: "border-[var(--warning)]/40 hover:bg-[var(--warning)]/10",
  3: "border-primary/40 hover:bg-primary/10",
  4: "border-emerald-500/40 hover:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
};

/**
 * Intermittent Lesson Plan player (ADR-005).
 *
 * Drives deterministic FSRS-5 recall over extracted `SKILL.md` skills,
 * `docs/adr/ADR-*.md` laws, and `spec/golden-paths/registry.json` golden paths.
 * Grading is 100% deterministic via `/api/skills/packs/:id/deck/check`.
 */
export function SkillLessonPlan({
  packId,
  packName,
}: {
  packId: string;
  packName: string;
}): React.ReactElement {
  const [dailyNewCap, setDailyNewCap] = useState(3);
  const [mode, setMode] = useState<"verified" | "flashcard">("verified");
  const [practiceMode, setPracticeMode] = useState(true);
  const [practiceCards, setPracticeCards] = useState<Record<string, PracticeCardFraming>>({});
  const [summary, setSummary] = useState<DeckSummary | null>(null);
  const [pacing, setPacing] = useState<LessonPacing | null>(null);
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

  const loadDeck = useCallback(async () => {
    setError(null);
    try {
      const data = await api.skillDeck(packId, { dailyNewCap });
      setSummary(data.summary);
      setPacing(data.pacing);
      setNextCard(data.nextCard);
      setRevealed(false);
      setGiven("");
      setVerifiedResult(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [packId, dailyNewCap]);

  useEffect(() => {
    void loadDeck();
  }, [loadDeck]);

  useEffect(() => {
    let cancelled = false;
    api
      .skillPractice(packId)
      .then((res) => {
        if (!cancelled) setPracticeCards(res.practice.cards ?? {});
      })
      .catch(() => {
        if (!cancelled) setPracticeCards({});
      });
    return () => {
      cancelled = true;
    };
  }, [packId]);

  const handleCheck = async () => {
    if (!nextCard || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.checkSkillDeckCard(packId, nextCard.card.id, given);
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
  };

  const handleRate = async (rating: 1 | 2 | 3 | 4) => {
    if (!nextCard || busy) return;
    setBusy(true);
    setError(null);
    try {
      const data = await api.reviewSkillDeckCard(packId, {
        cardId: nextCard.card.id,
        rating,
        dailyNewCap,
      });
      setSummary(data.summary);
      setPacing(data.pacing);
      setNextCard(data.nextCard);
      setRevealed(false);
      setGiven("");
      setVerifiedResult(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSuspend = async () => {
    if (!nextCard || busy) return;
    setBusy(true);
    setError(null);
    try {
      const data = await api.suspendSkillDeckCard(packId, nextCard.card.id, true, dailyNewCap);
      setSummary(data.summary);
      setPacing(data.pacing);
      setNextCard(data.nextCard);
      setRevealed(false);
      setGiven("");
      setVerifiedResult(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleExport = async (format: "tsv" | "apkg") => {
    setError(null);
    try {
      await api.exportSkillDeck(packId, format, `${packName}-lesson.${format}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div data-psq="skill-lesson-view" className="space-y-4">
      {/* Pacing & stats strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border bg-card p-3.5 shadow-sm">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold">
            <GraduationCap className="size-4 text-primary" />
            Intermittent Lesson Plan
          </span>
          {pacing ? (
            <Badge
              variant={pacing.capped ? "secondary" : "default"}
              data-psq="lesson-pacing-badge"
              className="font-mono text-[11px]"
            >
              {pacing.introducedToday}/{pacing.dailyNewCap} new today
            </Badge>
          ) : null}
          {summary ? (
            <>
              <Badge variant="outline" className="text-[11px]">
                {summary.due} due
              </Badge>
              {summary.drifted > 0 ? (
                <Badge variant="destructive" className="text-[11px]">
                  {summary.drifted} drifted
                </Badge>
              ) : null}
              <Badge variant="outline" className="text-[11px]">
                {summary.mastered}/{summary.total} mastered
              </Badge>
            </>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center gap-1 rounded-md border bg-muted/40 px-2 py-1 text-[11px]">
            <span className="text-muted-foreground">Daily cap:</span>
            {[1, 3, 5, 10].map((cap) => (
              <button
                key={cap}
                type="button"
                onClick={() => setDailyNewCap(cap)}
                className={cn(
                  "rounded px-1.5 py-0.5 font-mono transition-colors",
                  dailyNewCap === cap
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {cap}
              </button>
            ))}
          </div>

          <Button
            variant={practiceMode ? "secondary" : "outline"}
            size="sm"
            data-psq="lesson-toggle-practice"
            className="h-7 gap-1 px-2 text-xs"
            onClick={() => setPracticeMode((v) => !v)}
          >
            <GraduationCap className="size-3" />
            {practiceMode ? "Abstract practice" : "Raw 1:1"}
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-7 gap-1 px-2 text-xs"
            onClick={() => setMode((m) => (m === "verified" ? "flashcard" : "verified"))}
          >
            <BookOpen className="size-3" />
            {mode === "verified" ? "Verified" : "Flashcard"}
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-7 gap-1 px-2 text-xs"
            onClick={() => void handleExport("tsv")}
          >
            <Download className="size-3" />
            Anki TSV
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-7 gap-1 px-2 text-xs"
            onClick={() => void handleExport("apkg")}
          >
            <Download className="size-3" />
            .apkg
          </Button>
        </div>
      </div>

      {error ? (
        <div className="flex items-center gap-2 rounded-xl border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
          <AlertTriangle className="size-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      {!nextCard ? (
        <Card data-psq="lesson-done-card" className="mx-auto max-w-2xl py-8 text-center">
          <CardContent className="space-y-2 text-sm">
            <CheckCircle2 className="mx-auto size-8 text-emerald-500" />
            <p className="font-semibold">
              {pacing?.capped
                ? `Daily intermittent cap reached (${pacing.introducedToday}/${pacing.dailyNewCap} new concepts introduced today).`
                : "All due and new lesson cards for this pack are complete."}
            </p>
            <p className="text-xs text-muted-foreground">
              Reviewed concepts will resurface automatically via FSRS-5 or immediately if an ADR,
              SKILL.md, or golden path changes on disk.
            </p>
          </CardContent>
        </Card>
      ) : (
        <Card data-psq="lesson-card" className="mx-auto max-w-2xl">
          <CardHeader className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="secondary" className="font-mono text-[10px]">
                  {nextCard.card.generator}
                </Badge>
                {nextCard.drifted ? (
                  <Badge variant="destructive" className="text-[10px]">
                    drifted — source changed
                  </Badge>
                ) : (
                  <Badge variant="outline" className="text-[10px]">
                    {nextCard.progress.state}
                  </Badge>
                )}
              </div>
              {nextCard.card.citation ? (
                <span className="font-mono text-[10px] text-muted-foreground">
                  {nextCard.card.citation}
                </span>
              ) : null}
            </div>
            {(() => {
              const framing = practiceMode ? practiceCards[nextCard.card.id] : undefined;
              return (
                <>
                  {framing ? (
                    <div
                      data-psq="lesson-practice-concept"
                      className="flex flex-wrap items-center gap-1.5 text-[11px]"
                    >
                      <Badge variant="secondary" className="font-normal text-[10px]">
                        {framing.practiceConcept}
                      </Badge>
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {framing.languageContext}
                      </span>
                    </div>
                  ) : null}
                  <CardTitle className="text-base leading-snug">
                    {framing ? framing.framedPrompt : nextCard.card.prompt}
                  </CardTitle>
                  {framing?.conceptHint && !revealed ? (
                    <p className="text-xs text-muted-foreground">Focus: {framing.conceptHint}</p>
                  ) : null}
                </>
              );
            })()}
          </CardHeader>

          <CardContent className="space-y-4">
            {mode === "verified" && !revealed ? (
              <div className="space-y-2.5 rounded-xl border bg-muted/30 p-3.5">
                {nextCard.card.gradeMode === "choice" && nextCard.card.choices ? (
                  <div className="grid gap-1.5">
                    {nextCard.card.choices.map((c, idx) => (
                      <button
                        key={`${idx}-${c}`}
                        type="button"
                        data-psq={`lesson-choice-${idx}`}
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
                ) : (
                  <input
                    type="text"
                    value={given}
                    onChange={(e) => setGiven(e.target.value)}
                    placeholder="Type canonical slug or file path…"
                    className="w-full rounded-md border bg-background px-3 py-2 font-mono text-xs"
                  />
                )}
                <div className="flex items-center justify-between gap-2">
                  <Button
                    size="sm"
                    data-psq="lesson-check"
                    disabled={busy || given.trim() === ""}
                    onClick={() => void handleCheck()}
                  >
                    Check answer
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    data-psq="lesson-reveal"
                    onClick={() => setRevealed(true)}
                  >
                    <Eye className="mr-1 size-3.5" />
                    Reveal
                  </Button>
                </div>
              </div>
            ) : !revealed ? (
              <Button
                className="w-full"
                data-psq="lesson-reveal"
                onClick={() => setRevealed(true)}
              >
                <Eye className="mr-1.5 size-4" />
                Show canonical answer
              </Button>
            ) : null}

            {revealed ? (
              <div className="space-y-3 rounded-xl border bg-muted/30 p-4">
                {verifiedResult ? (
                  <div
                    data-psq="lesson-verdict"
                    className={cn(
                      "flex items-center gap-2 rounded-lg border px-3 py-2 text-xs",
                      verifiedResult.correct
                        ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                        : "border-destructive/40 bg-destructive/10 text-destructive",
                    )}
                  >
                    {verifiedResult.correct ? (
                      <CheckCircle2 className="size-4 shrink-0" />
                    ) : (
                      <XCircle className="size-4 shrink-0" />
                    )}
                    <span>
                      {verifiedResult.correct ? "Correct" : "Incorrect"} — {verifiedResult.detail}
                    </span>
                  </div>
                ) : null}

                <div>
                  <div className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                    Canonical answer
                  </div>
                  <div className="mt-1 font-mono text-sm font-semibold">
                    {nextCard.card.canonicalAnswer}
                  </div>
                  {practiceMode && practiceCards[nextCard.card.id] ? (
                    <div
                      data-psq="lesson-practice-takeaway"
                      className="mt-2.5 space-y-1 rounded-lg border border-primary/20 bg-primary/5 p-2.5 text-xs"
                    >
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-primary">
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
                    <p className="mt-1.5 text-xs text-muted-foreground">
                      {nextCard.card.rationale}
                    </p>
                  ) : null}
                </div>

                <div className="grid grid-cols-2 gap-2 pt-1 sm:grid-cols-4">
                  {nextCard.previews.map((iv) => (
                    <button
                      key={iv.rating}
                      type="button"
                      data-psq={`lesson-rate-${iv.rating}`}
                      disabled={busy}
                      onClick={() => void handleRate(iv.rating)}
                      className={cn(
                        "flex flex-col items-center rounded-lg border px-2 py-2 text-xs transition-colors",
                        RATING_STYLE[iv.rating],
                        verifiedResult?.suggestedRating === iv.rating && "ring-2 ring-primary",
                      )}
                    >
                      <span className="font-semibold">{iv.label}</span>
                      <span className="font-mono text-[10px] opacity-75">{iv.intervalText}</span>
                    </button>
                  ))}
                </div>

                <div className="flex justify-end">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 text-xs text-muted-foreground"
                    disabled={busy}
                    onClick={() => void handleSuspend()}
                  >
                    <EyeOff className="mr-1 size-3" />
                    Suspend card
                  </Button>
                </div>
              </div>
            ) : null}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
