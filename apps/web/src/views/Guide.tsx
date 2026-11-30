import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Compass,
  GitBranch,
  Layers,
  RefreshCw,
  Search,
  Sparkles,
} from "lucide-react";
import {
  api,
  type InterpretJobStatus,
  type InterpretTier,
  type RepoGuideCache,
} from "@/lib/api";
import { desktop, isDesktop } from "@/lib/desktop";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

interface Props {
  repoId: string;
  repoPath: string;
  onInspectEntity: (name: string) => void;
  onOpenStudy: () => void;
}

function tierLabel(tier: InterpretTier): string {
  if (tier === "cloud") return "cloud-verified";
  if (tier === "local") return "local-llm";
  return "deterministic";
}

function CiteChip({
  file,
  repoPath,
  canOpen,
}: {
  file: string;
  repoPath: string;
  canOpen: boolean;
}): React.ReactElement {
  if (canOpen) {
    return (
      <button
        type="button"
        onClick={() => void desktop()?.openInEditor(`${repoPath}/${file}`, 1)}
        className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground hover:text-foreground hover:underline"
      >
        {file}
      </button>
    );
  }
  return (
    <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
      {file}
    </span>
  );
}

/**
 * Editorial Human Reader (`Guide` tab, M4).
 *
 * Separates verified ground-truth facts/citations from companion plain-English
 * commentary, and upgrades incrementally as the background local/cloud worker
 * grinds through the extracted EntityGraph.
 */
export function Guide({
  repoId,
  repoPath,
  onInspectEntity,
  onOpenStudy,
}: Props): React.ReactElement {
  const [guide, setGuide] = useState<RepoGuideCache | null>(null);
  const [status, setStatus] = useState<InterpretJobStatus | null>(null);
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadGuide = useCallback(async () => {
    setError(null);
    try {
      const res = await api.guide(repoId);
      setGuide(res.guide);
      setStatus(res.status);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [repoId]);

  useEffect(() => {
    void loadGuide();
  }, [loadGuide]);

  // Poll status while background interpreter is actively grinding
  useEffect(() => {
    if (status?.state !== "running") return;
    const timer = setInterval(() => {
      void (async () => {
        try {
          const st = await api.interpretStatus(repoId);
          setStatus(st.status);
          if (st.status.state !== "running") {
            await loadGuide();
          }
        } catch {
          // ignore transient poll failures
        }
      })();
    }, 2000);
    return () => clearInterval(timer);
  }, [loadGuide, repoId, status?.state]);

  const handleRun = async (cloudPolish = false) => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.runInterpret(repoId, { cloudPolish });
      setGuide(res.guide);
      setStatus(res.status);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const entityList = useMemo(() => {
    if (!guide) return [];
    const list = Object.values(guide.entities).sort((a, b) => a.name.localeCompare(b.name));
    const q = filter.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (e) =>
        e.name.toLowerCase().includes(q) ||
        e.tableName.toLowerCase().includes(q) ||
        e.role.toLowerCase().includes(q) ||
        e.relationships.toLowerCase().includes(q),
    );
  }, [filter, guide]);

  const canOpen = isDesktop();

  if (error && !guide) {
    return (
      <Card className="border-destructive/40 py-4">
        <CardContent className="px-4 text-xs text-destructive">{error}</CardContent>
      </Card>
    );
  }

  if (!guide) {
    return (
      <Card className="py-8 text-center">
        <CardContent className="text-xs text-muted-foreground">Loading guide…</CardContent>
      </Card>
    );
  }

  return (
    <div data-psq="guide-view" className="space-y-4">
      {/* Status & Controls Bar */}
      <Card className="gap-2 py-3">
        <CardContent className="flex flex-wrap items-center gap-2 px-4">
          <div className="mr-auto flex flex-wrap items-center gap-2 text-xs">
            <Badge variant="secondary" className="gap-1 font-mono text-[11px]">
              <CheckCircle2 className="size-3 text-emerald-600" />
              {status?.state === "running"
                ? `Interpreting · ${status.completed}/${status.total}`
                : tierLabel(guide.brief.tier)}
            </Badge>
            <span className="text-muted-foreground">
              {guide.stats.llmItems > 0
                ? `${guide.stats.llmItems}/${guide.stats.totalItems} LLM-verified · ${guide.stats.deterministicFallback} deterministic`
                : `${guide.stats.totalItems} deterministic verified notes`}
            </span>
            {guide.stats.rejectedCount > 0 ? (
              <Badge variant="outline" className="font-mono text-[10px] text-[var(--warning)]">
                {guide.stats.rejectedCount} rejected by verifier
              </Badge>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2.5 text-xs"
              data-psq="guide-run-interpret"
              disabled={busy || status?.state === "running"}
              onClick={() => void handleRun(false)}
            >
              <RefreshCw className={cn("mr-1 size-3", (busy || status?.state === "running") && "animate-spin")} />
              {status?.tierConfigured === "deterministic" ? "Refresh baseline" : "Interpret locally"}
            </Button>
            {status?.cloudAllowed ? (
              <Button
                size="sm"
                variant="secondary"
                className="h-7 px-2.5 text-xs"
                disabled={busy || status.state === "running"}
                onClick={() => void handleRun(true)}
              >
                <Sparkles className="mr-1 size-3" />
                Cloud polish brief
              </Button>
            ) : null}
            <Button size="sm" variant="ghost" className="h-7 px-2.5 text-xs" onClick={onOpenStudy}>
              <BookOpen className="mr-1 size-3" />
              Study in Anki
            </Button>
          </div>
        </CardContent>
      </Card>

      {error ? (
        <Card className="border-destructive/40 py-2.5">
          <CardContent className="px-4 text-xs text-destructive">{error}</CardContent>
        </Card>
      ) : null}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[200px_minmax(0,1fr)]">
        {/* Sticky Table of Contents */}
        <nav
          aria-label="Guide contents"
          className="hidden space-y-3 xl:sticky xl:top-16 xl:block xl:self-start"
        >
          <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Contents
          </div>
          <ul className="space-y-1 text-xs text-muted-foreground">
            <li>
              <a href="#guide-brief" className="hover:text-foreground">
                Executive brief
              </a>
            </li>
            {guide.areas.length > 0 ? (
              <li>
                <a href="#guide-areas" className="hover:text-foreground">
                  Feature areas ({guide.areas.length})
                </a>
              </li>
            ) : null}
            <li>
              <a href="#guide-entities" className="hover:text-foreground">
                Entities ({Object.keys(guide.entities).length})
              </a>
            </li>
          </ul>
          <div className="border-t pt-2.5 font-mono text-[10px] text-muted-foreground">
            digest {guide.graphDigest.slice(0, 10)}
          </div>
        </nav>

        {/* Main Editorial Prose Column */}
        <div className="min-w-0 space-y-4">
          {/* Executive Brief */}
          <Card id="guide-brief" data-psq="guide-brief" className="gap-3 py-5">
            <CardHeader className="px-6">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Compass className="size-4" />
                  Executive Brief — {guide.repoName}
                </CardTitle>
                <Badge variant="outline" className="font-mono text-[10px]">
                  {tierLabel(guide.brief.tier)}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-4 px-6 text-sm leading-relaxed">
              <p>{guide.brief.summary}</p>
              <p className="text-muted-foreground">{guide.brief.architecture}</p>

              <div className="grid gap-3 pt-1 sm:grid-cols-2">
                <div className="rounded-xl border bg-muted/25 p-3.5">
                  <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Hotspots &amp; coupling
                  </div>
                  <ul className="space-y-1 text-xs">
                    {guide.brief.hotspots.map((h) => (
                      <li key={h} className="leading-snug">
                        • {h}
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="rounded-xl border border-[var(--warning)]/30 bg-[var(--warning)]/5 p-3.5">
                  <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--warning)]">
                    <AlertTriangle className="size-3.5" />
                    What psq cannot see
                  </div>
                  <ul className="space-y-1 text-xs text-muted-foreground">
                    {guide.brief.blindSpots.map((b) => (
                      <li key={b} className="leading-snug">
                        • {b}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              {guide.brief.citations.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-[11px] text-muted-foreground">Grounded in:</span>
                  {guide.brief.citations.map((c) => (
                    <CiteChip key={c} file={c} repoPath={repoPath} canOpen={canOpen} />
                  ))}
                </div>
              ) : null}
            </CardContent>
          </Card>

          {/* Feature Areas */}
          {guide.areas.length > 0 ? (
            <Card id="guide-areas" className="gap-3 py-5">
              <CardHeader className="px-6">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Layers className="size-4" />
                  Feature Areas ({guide.areas.length})
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 px-6">
                {guide.areas.map((area) => (
                  <div key={area.key} className="space-y-2 rounded-xl border p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold">{area.label}</span>
                      <Badge variant="outline" className="font-mono text-[10px]">
                        {area.routes.length} routes · {area.entities.length} entities
                      </Badge>
                    </div>
                    <p className="text-xs leading-relaxed text-muted-foreground">{area.overview}</p>
                    {area.entities.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {area.entities.map((eName) => (
                          <button
                            key={eName}
                            type="button"
                            onClick={() => onInspectEntity(eName)}
                            className="rounded-md bg-muted px-2 py-0.5 font-mono text-[11px] hover:underline"
                          >
                            {eName}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ))}
              </CardContent>
            </Card>
          ) : null}

          {/* Entities */}
          <Card id="guide-entities" data-psq="guide-entities" className="gap-3 py-5">
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 px-6">
              <CardTitle className="flex items-center gap-2 text-base">
                <GitBranch className="size-4" />
                Entity Notes ({entityList.length})
              </CardTitle>
              <div className="relative w-56">
                <Search className="pointer-events-none absolute top-2 left-2.5 size-3.5 text-muted-foreground" />
                <input
                  type="search"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder="Filter entities…"
                  className="h-8 w-full rounded-lg border bg-background pr-2.5 pl-8 text-xs"
                />
              </div>
            </CardHeader>
            <CardContent className="divide-y px-6">
              {entityList.length === 0 ? (
                <p className="py-4 text-xs text-muted-foreground">No entities match that filter.</p>
              ) : (
                entityList.map((e) => (
                  <div key={e.name} className="space-y-2 py-3.5 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-semibold">{e.name}</span>
                      <span className="font-mono text-[11px] text-muted-foreground">({e.tableName})</span>
                      {e.hasInferred ? (
                        <Badge variant="outline" className="text-[10px] text-[var(--warning)]">
                          includes inferred links
                        </Badge>
                      ) : null}
                      <Badge variant="outline" className="font-mono text-[10px]">
                        {tierLabel(e.tier)}
                      </Badge>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="ml-auto h-6 px-2 text-[11px]"
                        onClick={() => onInspectEntity(e.name)}
                      >
                        Inspect in graph
                      </Button>
                    </div>
                    <p className="text-xs leading-relaxed">{e.role}</p>
                    <p className="text-xs leading-relaxed text-muted-foreground">{e.relationships}</p>
                    {e.driftNote ? (
                      <div className="rounded-lg border border-[var(--warning)]/40 bg-[var(--warning)]/5 px-2.5 py-1.5 text-xs">
                        {e.driftNote}
                      </div>
                    ) : null}
                    {e.citations.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {e.citations.map((c) => (
                          <CiteChip key={c} file={c} repoPath={repoPath} canOpen={canOpen} />
                        ))}
                      </div>
                    ) : null}
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
