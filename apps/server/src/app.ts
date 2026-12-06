import { createHash, timingSafeEqual } from "node:crypto";
import { resolve } from "node:path";
import express, {
  type Express, type NextFunction, type Request, type Response,
} from "express";
import { NoEntitiesError, Workspace } from "./workspace.js";
import { SrsStore } from "./srs-store.js";
import { InterpretStore } from "./interpret-store.js";
import { PracticeStore } from "./practice-store.js";
import { SkillInterpretStore, SkillPackStore } from "./skill-store.js";
import { buildTaskPacket, collectDrifts } from "./packet.js";
import { drift, summarizeSkillPack } from "@psq/extract";
import { blindSpots, checkArea, graphDigestOf, repoGaps, HOW_TO_READ } from "@psq/explain";
import {
  areasFor, journeysOf, refsFor, routeFlow, searchEntities, DEFAULT_FLOW_DEPTH, MATCH_FIELDS,
} from "@psq/graph";
import {
  InterpretEngine,
  PracticeFramingEngine,
  practiceDigestOf,
  SkillInterpretEngine,
  type LlmProvider,
} from "@psq/interpret";
import { grade } from "@psq/quiz";
import { RefVia, Section } from "@psq/schema";
import {
  DEFAULT_DAILY_NEW_CAP,
  createInitialProgress,
  exportAnkiApkg,
  exportAnkiTsv,
  filterDeckCards,
  hydrateDeck,
  isRating,
  previewIntervals,
  projectSkillPackCards,
  projectStudyCards,
  scheduleReview,
  selectNextCard,
  selectNextLessonCard,
  summarizeDeck,
  type DeckFilter,
} from "@psq/srs";

/**
 * The JSON API. Both shells talk to this and nothing else:
 * the browser over HTTP, and Electron over the same HTTP on a local port.
 *
 * Keeping one seam means the desktop app and a hosted deployment cannot drift
 * apart, and it is the reason Electron costs ~100 lines rather than a second
 * application.
 */

/** Questions are sent without their answers. The server grades, never the client. */
function publicQuestion(q: {
  id: string; section: string; kind: string; gradeMode: string;
  generator: string; prompt: string; choices?: string[]; subjects: string[];
  sqlTemplate?: string;
}): Record<string, unknown> {
  return {
    id: q.id,
    section: q.section,
    kind: q.kind,
    gradeMode: q.gradeMode,
    generator: q.generator,
    prompt: q.prompt,
    choices: q.choices,
    subjects: q.subjects,
    // Free-form SQL questions need a bigger input box; the UI keys off this.
    templated: q.gradeMode === "exec" ? Boolean(q.sqlTemplate) : undefined,
  };
}

/** Upper bound for `?depth=` on /flow; the walk is breadth-first and deduped, this just keeps input sane. */
const MAX_FLOW_DEPTH = 20;
/** Upper bound for `?depth=` on /journeys: the walkthrough's range (MCP tool and `psq explain` both stop at 10). */
const MAX_JOURNEY_DEPTH = 10;

function fail(res: Response, status: number, message: string): void {
  res.status(status).json({ error: message });
}

/**
 * Wrap a handler so a thrown Error becomes a clean 400 rather than a stack.
 *
 * `NoEntitiesError` is the one error whose body carries more than `error`:
 * `{ error, code: "no-entities", coverage }`. `error` stays the human message
 * (the web client shows it as-is); `code` is the machine field. Every other
 * error keeps the bare `{ error }` body.
 */
function handler(fn: (req: Request, res: Response) => void) {
  return (req: Request, res: Response): void => {
    try {
      fn(req, res);
    } catch (err) {
      if (err instanceof NoEntitiesError) {
        res.status(400).json({ error: err.message, code: err.code, coverage: err.coverage });
        return;
      }
      fail(res, 400, err instanceof Error ? err.message : String(err));
    }
  };
}

export interface AppOptions {
  /**
   * When set, every `/api` request must carry `Authorization: Bearer <token>`.
   * When absent no middleware is added at all, so loopback development, the
   * desktop shell and the test suites see exactly the app they always had.
   */
  token?: string;
  /**
   * Where the on-disk store lives. Forwarded to the default Workspace only —
   * a caller that supplies its own Workspace has already made this choice.
   * Undefined means persistence is off (D-Gb-7).
   */
  stateDir?: string;
  /** Where store failures are reported. Defaults to `console.error`. */
  log?: (line: unknown) => void;
  /** Optional LLM provider seam for `@psq/interpret` (tests or custom gateway). */
  interpretProvider?: LlmProvider;
  /** Optional explicit skill pack roots for `/api/skills` (pass `[]` in tests to skip auto-discovery). */
  skillPackRoots?: readonly string[];
}

/**
 * Constant-time bearer check.
 *
 * Both sides are hashed first so `timingSafeEqual` always compares two 32-byte
 * buffers — otherwise a length mismatch throws and the length itself leaks.
 */
function bearerGate(token: string) {
  const want = createHash("sha256").update(token).digest();
  return (req: Request, res: Response, next: NextFunction): void => {
    // Node does NOT join duplicate Authorization headers the way it joins
    // most others: it keeps the first line and discards the rest, so a second
    // header cannot append to or override the first. A single comma-joined
    // value ("Bearer a, Bearer b") reaches here intact and fails the compare,
    // which is the safe direction.
    const header = req.get("authorization") ?? "";
    const space = header.indexOf(" ");
    const scheme = space === -1 ? "" : header.slice(0, space);
    const presented = space === -1 ? "" : header.slice(space + 1).trim();
    const got = createHash("sha256").update(presented).digest();
    // The scheme is case-insensitive per RFC 7235; the token is not.
    if (scheme.toLowerCase() !== "bearer" || !timingSafeEqual(want, got)) {
      res.setHeader("WWW-Authenticate", "Bearer");
      fail(res, 401, "unauthorized");
      return;
    }
    next();
  };
}

export function createApp(
  provided?: Workspace,
  options: AppOptions = {},
): {
  app: Express;
  workspace: Workspace;
} {
  // Built here rather than as a default parameter value: a default parameter
  // is evaluated before `options` is in scope, so there would be no seam
  // through which a stateDir could reach the Workspace.
  const workspace =
    provided ?? new Workspace(undefined, { stateDir: options.stateDir, log: options.log });
  const srsStore = new SrsStore({ stateDir: options.stateDir, log: options.log });
  const interpretEngine = new InterpretEngine({
    provider: options.interpretProvider,
    persistence: new InterpretStore({ stateDir: options.stateDir, log: options.log }),
  });
  const skillPackStore = new SkillPackStore({
    initialRoots: options.skillPackRoots,
    log: options.log,
  });
  const skillInterpretEngine = new SkillInterpretEngine({
    provider: options.interpretProvider,
    persistence: new SkillInterpretStore({ stateDir: options.stateDir, log: options.log }),
  });
  const skillSrsStore = new SrsStore({
    stateDir: options.stateDir,
    subdir: "skill-srs",
    log: options.log,
  });
  const repoPracticeEngine = new PracticeFramingEngine({
    provider: options.interpretProvider,
    persistence: new PracticeStore({
      stateDir: options.stateDir,
      subdir: "practice",
      log: options.log,
    }),
  });
  const skillPracticeEngine = new PracticeFramingEngine({
    provider: options.interpretProvider,
    persistence: new PracticeStore({
      stateDir: options.stateDir,
      subdir: "skill-practice",
      log: options.log,
    }),
  });
  const app = express();
  // Mounted before the body parser on purpose: an unauthorized request is
  // rejected before the server spends anything reading or parsing its body.
  if (options.token !== undefined && options.token !== "") {
    app.use("/api", bearerGate(options.token));
  }
  app.use(express.json({ limit: "1mb" }));

  app.get("/api/health", (_req, res) => {
    // `rehydrate` and not just a count: for a LaunchAgent this endpoint is the
    // only surface, and `repos: 0` cannot tell "persistence is off" from
    // "rehydrate ran and the store was empty" from "rehydrate is still going".
    res.json({ ok: true, repos: workspace.list().length, rehydrate: workspace.rehydrateStatus() });
  });

  app.get("/api/repos", (_req, res) => {
    res.json({ repos: workspace.list() });
  });

  // A repo with no entities is refused 400 with `{ error, code: "no-entities", coverage }`.
  app.post("/api/repos", handler((req, res) => {
    const body = req.body as { path?: unknown; seed?: unknown; rows?: unknown };
    if (typeof body.path !== "string" || body.path.trim() === "") {
      fail(res, 400, "Give the path to a repo to open.");
      return;
    }
    const repo = workspace.open(body.path.trim(), {
      seed: typeof body.seed === "number" ? body.seed : undefined,
      rows: typeof body.rows === "number" ? body.rows : undefined,
    });
    res.status(201).json({ repo: workspace.summarize(repo) });
  }));

  app.delete("/api/repos/:id", handler((req, res) => {
    const id = String(req.params["id"]);
    // `forget` runs unconditionally, and its result counts. Rehydrate
    // deliberately keeps the files of entries it could not load, so an entry
    // that is on disk but not in the Map — a corrupt envelope, an unmounted
    // volume — would otherwise be undeletable through any surface and retried
    // on every restart forever (D-Gb-5).
    const closed = workspace.close(id);
    const forgotten = workspace.forget(id);
    if (!closed && !forgotten) {
      fail(res, 404, "That repo is not open.");
      return;
    }
    res.json({ closed: true });
  }));

  app.get("/api/repos/:id/graph", handler((req, res) => {
    const repo = workspace.get(String(req.params["id"]));
    if (!repo) {
      fail(res, 404, "That repo is not open.");
      return;
    }
    res.json({ graph: repo.graph });
  }));

  /** Auto-detected service profile + summary counts for Service Map topology joins (M1). */
  app.get("/api/repos/:id/profile", handler((req, res) => {
    const repo = workspace.get(String(req.params["id"]));
    if (!repo) {
      fail(res, 404, "That repo is not open.");
      return;
    }
    const driftCount = collectDrifts(repo.graph).length;
    const cards = projectStudyCards(repo.graph, repo.questions);
    const deckSummary = summarizeDeck(cards, srsStore.getMap(repo.id), Date.now());
    res.json({
      id: repo.id,
      path: repo.path,
      name: workspace.summarize(repo).name,
      provider: repo.graph.provider,
      sourceFingerprint: repo.sourceFingerprint,
      serviceProfile: repo.graph.serviceProfile ?? null,
      counts: {
        entities: repo.graph.entities.length,
        relations: repo.graph.relations.length,
        shapes: repo.graph.shapes.length,
        routes: repo.graph.routes.length,
        clientCalls: repo.graph.clientCalls.length,
        components: repo.graph.components.length,
        warnings: repo.graph.warnings.length,
        driftedShapes: driftCount,
        driftedCards: deckSummary.drifted,
        dueCards: deckSummary.due,
      },
    });
  }));

  /**
   * Partial entity search. `searchEntities` returns the hits; the route wraps
   * them in an EntitySearchResult, so the body is never a bare array.
   *
   * Guard order is deliberate: the repo lookup runs FIRST, then `q` validation
   * (404 beats 400). An unknown repo is unknown whatever the query says.
   *
   * `q` must be a string and is not coerced. With express's "simple" query
   * parser `?q=a&q=b` arrives as `["a","b"]`, which `String(...)` would
   * silently search as `"a,b"` and `.trim()` would throw on. Missing `q` is a
   * 400; present-but-empty (`?q=`) is a 200 with no hits — a deliberate
   * asymmetry between "you asked nothing" and "you asked wrong".
   */
  app.get("/api/repos/:id/search", handler((req, res) => {
    const repo = workspace.get(String(req.params["id"]));
    if (!repo) {
      fail(res, 404, "That repo is not open.");
      return;
    }
    const q = req.query["q"];
    if (typeof q !== "string") {
      fail(res, 400, "Give a single ?q= search term.");
      return;
    }
    res.json({ query: q, searched: [...MATCH_FIELDS], hits: searchEntities(repo.graph, q) });
  }));

  /**
   * Where one entity is MENTIONED. `graph.entityRefs` already carries this;
   * without the route it is reachable only by pulling the whole graph and
   * filtering client-side — 20 refs on the fixture, 241 on repoA.
   *
   * `entity` is a query parameter, not a path segment: entity names are not
   * URL-safe in general, and `:id/refs` keeps the collection addressable for a
   * later "all refs" form.
   *
   * `known` is reported SEPARATELY from `refs` (D-Hb2-4) because `refs: []` is
   * otherwise ambiguous between "referenced nowhere" and "you typed a name
   * this repo has never heard of" — and the walker's name-keying imprecision
   * (D-Hb-13) makes that a live concern. An unknown entity is a 200 with
   * `known: false`, never a 404: on this route 404 means the REPO is not open,
   * and one status code must mean one thing.
   *
   * Guard order copies /search above: the repo lookup runs FIRST, then
   * validation, so 404 beats 400 and the two endpoints cannot disagree.
   * Neither parameter is coerced — with express's "simple" query parser
   * `?entity=a&entity=b` arrives as ["a","b"], which `String(...)` would
   * quietly look up as "a,b" and answer, confidently, with nothing.
   *
   * ONE decision is deliberately NOT copied from /search: a present-but-empty
   * `?entity=` is a 400 here, where /search answers `?q=` with a 200 and no
   * hits. The asymmetry is intentional — /search's empty query is a search
   * that found nothing, while an empty entity name can only be a malformed
   * lookup, and `known: false` would read as a fact about the repo.
   *
   * `via` is validated with the schema enum rather than a hand-written pair,
   * so the allowed set exists once. Note D-Hb2-6: `via: "dbSetName"` means the
   * matched token was the DbSet property name preceded by a `.` — a mention
   * rule, NOT evidence that the code went through the DbContext.
   */
  app.get("/api/repos/:id/refs", handler((req, res) => {
    const repo = workspace.get(String(req.params["id"]));
    if (!repo) {
      fail(res, 404, "That repo is not open.");
      return;
    }
    const entity = req.query["entity"];
    if (typeof entity !== "string" || entity.trim() === "") {
      fail(res, 400, "Give a single ?entity= name.");
      return;
    }
    const rawVia = req.query["via"];
    let via: RefVia | null = null;
    if (rawVia !== undefined) {
      const parsed = RefVia.safeParse(rawVia);
      if (!parsed.success) {
        fail(res, 400, "?via= must be entityName or dbSetName.");
        return;
      }
      via = parsed.data;
    }
    res.json({
      entity,
      via,
      known: repo.graph.entities.some((e) => e.name === entity),
      refs: refsFor(repo.graph, entity, { via: via ?? undefined }),
    });
  }));

  /** Feature areas, exactly as `areasFor` computes them. */
  app.get("/api/repos/:id/areas", handler((req, res) => {
    const repo = workspace.get(String(req.params["id"]));
    if (!repo) {
      fail(res, 404, "That repo is not open.");
      return;
    }
    res.json(areasFor(repo.graph));
  }));

  /**
   * The call chain behind one route: `routeFlow` for every route carrying the
   * exact `method` + `path` (two routes can share a key in different files).
   *
   * Guard order and param handling copy /refs: repo lookup FIRST (404 beats
   * 400), no coercion (`?path=a&path=b` is a 400, not "a,b"). An unknown route
   * is a 200 with `known: false` and no flows — 404 on this surface only ever
   * means the repo is not open. `flow: null` on a known route means it has no
   * handler psq can see, which is not the same as a flow that touches nothing.
   *
   * `depth` is optional and must be a plain integer 0..MAX_FLOW_DEPTH.
   */
  app.get("/api/repos/:id/flow", handler((req, res) => {
    const repo = workspace.get(String(req.params["id"]));
    if (!repo) {
      fail(res, 404, "That repo is not open.");
      return;
    }
    const method = req.query["method"];
    const path = req.query["path"];
    if (typeof method !== "string" || method.trim() === "" || typeof path !== "string" || path.trim() === "") {
      fail(res, 400, "Give a single ?method= and a single ?path=.");
      return;
    }
    const rawDepth = req.query["depth"];
    let maxDepth: number | undefined;
    if (rawDepth !== undefined) {
      if (typeof rawDepth !== "string" || !/^\d{1,2}$/.test(rawDepth) || Number(rawDepth) > MAX_FLOW_DEPTH) {
        fail(res, 400, `?depth= must be an integer from 0 to ${MAX_FLOW_DEPTH}.`);
        return;
      }
      maxDepth = Number(rawDepth);
    }
    const matched = repo.graph.routes.filter((r) => r.method === method && r.path === path);
    res.json({
      method,
      path,
      known: matched.length > 0,
      flows: matched.map((r) => ({
        route: { file: r.file, line: r.line },
        flow: routeFlow(repo.graph, r, { maxDepth }),
      })),
    });
  }));

  /**
   * Journeys (`journeysOf`) as data, for the walkthrough tab.
   *
   * No `?area=` → the index: every `areasFor` area in `areasFor` order (areas
   * with 0 journeys included, since the MCP tool and the CLI accept those
   * keys), per-area and total counts, the repo-level gaps, what psq cannot
   * see and the fixed "How to read this" lines. No journey bodies.
   * `?area=<key>` → that area's journeys, as `journeysOf` returns them.
   *
   * Guard order as /flow: repo lookup FIRST (404 beats 400), no coercion
   * (`?area=a&area=b` or `?depth=1&depth=2` is a 400). `depth` is 0..10, the
   * walkthrough's range; an empty `area=` is a 400, not "no filter".
   *
   * Cost: every request recomputes `journeysOf` (a flow walk per route).
   * Nothing is cached in `Workspace`, the same as /areas and /flow; the MCP
   * `walkthrough` tool does the same work today.
   */
  app.get("/api/repos/:id/journeys", handler((req, res) => {
    const repo = workspace.get(String(req.params["id"]));
    if (!repo) {
      fail(res, 404, "That repo is not open.");
      return;
    }
    const g = repo.graph;
    const rawDepth = req.query["depth"];
    let depth = DEFAULT_FLOW_DEPTH;
    if (rawDepth !== undefined) {
      if (typeof rawDepth !== "string" || !/^\d{1,2}$/.test(rawDepth) || Number(rawDepth) > MAX_JOURNEY_DEPTH) {
        fail(res, 400, `?depth= must be an integer from 0 to ${MAX_JOURNEY_DEPTH}.`);
        return;
      }
      depth = Number(rawDepth);
    }
    const rawArea = req.query["area"];
    if (rawArea !== undefined && typeof rawArea !== "string") {
      fail(res, 400, "Give at most one ?area=.");
      return;
    }
    // Throws `No area "x". Areas: …` (→ 400) for an unknown or empty key.
    const area = rawArea === undefined ? undefined : checkArea(g, rawArea);
    const journeys = journeysOf(g, { maxDepth: depth });
    const areas = areasFor(g).areas;

    if (area !== undefined) {
      const a = areas.find((x) => x.key === area)!;
      res.json({
        depth,
        area: { key: a.key, label: a.label, basis: a.basis },
        journeys: journeys.filter((j) => j.area === area),
      });
      return;
    }

    res.json({
      depth,
      areas: areas.map((a) => {
        const js = journeys.filter((j) => j.area === a.key);
        return {
          key: a.key,
          label: a.label,
          basis: a.basis,
          journeys: js.length,
          withCallers: js.filter((j) => j.callers.length > 0).length,
        };
      }),
      totals: {
        journeys: journeys.length,
        withCallers: journeys.filter((j) => j.callers.length > 0).length,
        cutAtDepth: journeys.filter((j) => j.truncatedByDepth).length,
        touchNone: journeys.filter((j) => j.entities.length === 0).length,
      },
      gaps: repoGaps(g),
      cannotSee: blindSpots(g),
      howToRead: HOW_TO_READ,
    });
  }));

  app.get("/api/repos/:id/layout", handler((req, res) => {
    const l = workspace.layoutOf(String(req.params["id"]));
    if (!l) {
      fail(res, 404, "That repo is not open.");
      return;
    }
    res.json({ layout: l });
  }));

  app.get("/api/repos/:id/layout3d", handler((req, res) => {
    const l = workspace.layout3dOf(String(req.params["id"]));
    if (!l) {
      fail(res, 404, "That repo is not open.");
      return;
    }
    res.json({ layout3d: l });
  }));

  app.get("/api/repos/:id/mermaid", handler((req, res) => {
    const m = workspace.mermaidOf(String(req.params["id"]));
    if (m === undefined) {
      fail(res, 404, "That repo is not open.");
      return;
    }
    res.type("text/plain").send(m);
  }));

  app.get("/api/repos/:id/questions", handler((req, res) => {
    const repo = workspace.get(String(req.params["id"]));
    if (!repo) {
      fail(res, 404, "That repo is not open.");
      return;
    }
    const byGenerator = new Map<string, number>();
    const byKind = new Map<string, number>();
    const bySection = new Map<string, number>();
    for (const q of repo.questions) {
      byGenerator.set(q.generator, (byGenerator.get(q.generator) ?? 0) + 1);
      byKind.set(q.kind, (byKind.get(q.kind) ?? 0) + 1);
      bySection.set(q.section, (bySection.get(q.section) ?? 0) + 1);
    }
    res.json({
      total: repo.questions.length,
      byGenerator: Object.fromEntries([...byGenerator].sort((a, b) => b[1] - a[1])),
      byKind: Object.fromEntries(byKind),
      bySection: Object.fromEntries([...bySection].sort((a, b) => b[1] - a[1])),
      subjects: [...new Set(repo.questions.flatMap((q) => q.subjects))].sort(),
    });
  }));

  /**
   * The declared structures beside the tables, plus the HTTP surface.
   *
   * Separate from /graph because a graph is about relationships and this is
   * about what a repo says its data looks like — and because the drift view
   * needs the pairing, which the diagram has no way to draw.
   */
  app.get("/api/repos/:id/shapes", handler((req, res) => {
    const repo = workspace.get(String(req.params["id"]));
    if (!repo) {
      fail(res, 404, "That repo is not open.");
      return;
    }
    const entities = new Map(repo.graph.entities.map((e) => [e.name, e]));
    res.json({
      shapes: repo.graph.shapes.map((shape) => {
        const entity = shape.mirrors ? entities.get(shape.mirrors) : undefined;
        return { ...shape, drift: entity ? drift(entity, shape) : null };
      }),
      routes: repo.graph.routes,
    });
  }));

  app.get("/api/repos/:id/selftest", handler((req, res) => {
    const findings = workspace.selftestOf(String(req.params["id"]));
    if (!findings) {
      fail(res, 404, "That repo is not open.");
      return;
    }
    res.json({ ok: findings.length === 0, findings });
  }));

  app.post("/api/repos/:id/quiz", handler((req, res) => {
    const body = req.body as { n?: unknown; seed?: unknown; sections?: unknown };
    const n = typeof body.n === "number" && body.n > 0 ? Math.min(body.n, 100) : 10;
    const sections = Array.isArray(body.sections)
      ? body.sections.filter((x): x is Section => Section.safeParse(x).success)
      : undefined;
    const session = workspace.startQuiz(
      String(req.params["id"]),
      n,
      typeof body.seed === "number" ? body.seed : undefined,
      sections,
    );
    res.status(201).json({
      session: {
        id: session.id,
        repoId: session.repoId,
        total: session.questionIds.length,
        index: 0,
      },
      questions: workspace.questionsOf(session).map(publicQuestion),
    });
  }));

  app.get("/api/quiz/:id", handler((req, res) => {
    const session = workspace.session(String(req.params["id"]));
    if (!session) {
      fail(res, 404, "That quiz session has ended.");
      return;
    }
    const correct = session.results.filter((r) => r.correct).length;
    res.json({
      session: {
        id: session.id,
        repoId: session.repoId,
        total: session.questionIds.length,
        index: session.index,
        correct,
        results: session.results,
      },
      questions: workspace.questionsOf(session).map(publicQuestion),
      weakAreas: workspace.weakAreas(session.id),
    });
  }));

  app.post("/api/quiz/:id/answer", handler((req, res) => {
    const body = req.body as { questionId?: unknown; answer?: unknown };
    if (typeof body.questionId !== "string") {
      fail(res, 400, "Say which question this answers.");
      return;
    }
    const outcome = workspace.answer(
      String(req.params["id"]),
      body.questionId,
      typeof body.answer === "string" ? body.answer : "",
    );
    res.json(outcome);
  }));

  // -------------------------------------------------------------------------
  // M3: FSRS Spaced-Repetition Anki Deck & Export
  // -------------------------------------------------------------------------

  const parseSection = (raw: unknown): Section | undefined => {
    if (typeof raw !== "string" || raw === "") return undefined;
    const parsed = Section.safeParse(raw);
    return parsed.success ? parsed.data : undefined;
  };

  const nextCardPayload = (
    repoId: string,
    cards: ReturnType<typeof projectStudyCards>,
    filter: Omit<DeckFilter, "state">,
    nowMs: number,
  ) => {
    const map = srsStore.getMap(repoId);
    const next = selectNextCard(cards, map, filter, nowMs);
    if (!next) return null;
    return {
      ...next,
      previews: previewIntervals(next.progress, nowMs),
    };
  };

  app.get("/api/repos/:id/deck", handler((req, res) => {
    const repo = workspace.get(String(req.params["id"]));
    if (!repo) {
      fail(res, 404, "That repo is not open.");
      return;
    }
    const nowMs = Date.now();
    const cards = projectStudyCards(repo.graph, repo.questions);
    const map = srsStore.getMap(repo.id);
    const filter: Omit<DeckFilter, "state"> = {
      section: parseSection(req.query["section"]),
      subject: typeof req.query["subject"] === "string" && req.query["subject"] !== "" ? req.query["subject"] : undefined,
    };
    res.json({
      summary: summarizeDeck(cards, map, nowMs),
      nextCard: nextCardPayload(repo.id, cards, filter, nowMs),
    });
  }));

  app.get("/api/repos/:id/deck/cards", handler((req, res) => {
    const repo = workspace.get(String(req.params["id"]));
    if (!repo) {
      fail(res, 404, "That repo is not open.");
      return;
    }
    const nowMs = Date.now();
    const cards = projectStudyCards(repo.graph, repo.questions);
    const map = srsStore.getMap(repo.id);
    const stateRaw = typeof req.query["state"] === "string" ? req.query["state"] : undefined;
    const validStates = new Set(["new", "learning", "review", "relearning", "due", "drifted", "suspended"]);
    const filter: DeckFilter = {
      section: parseSection(req.query["section"]),
      subject: typeof req.query["subject"] === "string" && req.query["subject"] !== "" ? req.query["subject"] : undefined,
      state: stateRaw && validStates.has(stateRaw) ? (stateRaw as DeckFilter["state"]) : undefined,
      q: typeof req.query["q"] === "string" ? req.query["q"] : undefined,
    };
    const filtered = filterDeckCards(hydrateDeck(cards, map, nowMs), filter);
    res.json({ total: filtered.length, cards: filtered });
  }));

  app.post("/api/repos/:id/deck/check", handler((req, res) => {
    const repo = workspace.get(String(req.params["id"]));
    if (!repo) {
      fail(res, 404, "That repo is not open.");
      return;
    }
    const body = req.body as { cardId?: unknown; given?: unknown };
    if (typeof body.cardId !== "string" || body.cardId === "") {
      fail(res, 400, "Give a cardId to check.");
      return;
    }
    const q = repo.questions.find((x) => x.id === body.cardId);
    if (!q) {
      fail(res, 404, "That card is not in this repo's deck.");
      return;
    }
    const result = grade(q, typeof body.given === "string" ? body.given : "", { db: repo.seeded.db });
    res.json({ result, suggestedRating: result.correct ? 3 : 1 });
  }));

  app.post("/api/repos/:id/deck/review", handler((req, res) => {
    const repo = workspace.get(String(req.params["id"]));
    if (!repo) {
      fail(res, 404, "That repo is not open.");
      return;
    }
    const body = req.body as {
      cardId?: unknown;
      rating?: unknown;
      given?: unknown;
      section?: unknown;
      subject?: unknown;
    };
    if (typeof body.cardId !== "string" || body.cardId === "") {
      fail(res, 400, "Give a cardId to review.");
      return;
    }
    if (!isRating(body.rating)) {
      fail(res, 400, "Rating must be 1 (Again), 2 (Hard), 3 (Good), or 4 (Easy).");
      return;
    }
    const q = repo.questions.find((x) => x.id === body.cardId);
    if (!q) {
      fail(res, 404, "That card is not in this repo's deck.");
      return;
    }
    const nowMs = Date.now();
    const cards = projectStudyCards(repo.graph, repo.questions);
    const card = cards.find((c) => c.id === body.cardId);
    if (!card) {
      fail(res, 404, "That card is not in this repo's deck.");
      return;
    }
    const map = srsStore.getMap(repo.id);
    const prev = map.get(card.id) ?? createInitialProgress(card.id, card.factHash);
    const nextProgress = scheduleReview(prev, body.rating, nowMs, card.factHash);
    srsStore.put(repo.id, nextProgress);

    const gradeResult =
      typeof body.given === "string" ? grade(q, body.given, { db: repo.seeded.db }) : undefined;

    const filter: Omit<DeckFilter, "state"> = {
      section: parseSection(body.section),
      subject: typeof body.subject === "string" && body.subject !== "" ? body.subject : undefined,
    };

    res.json({
      progress: nextProgress,
      ...(gradeResult ? { gradeResult } : {}),
      summary: summarizeDeck(cards, srsStore.getMap(repo.id), nowMs),
      nextCard: nextCardPayload(repo.id, cards, filter, nowMs),
    });
  }));

  app.post("/api/repos/:id/deck/suspend", handler((req, res) => {
    const repo = workspace.get(String(req.params["id"]));
    if (!repo) {
      fail(res, 404, "That repo is not open.");
      return;
    }
    const body = req.body as {
      cardId?: unknown;
      suspended?: unknown;
      section?: unknown;
      subject?: unknown;
    };
    if (typeof body.cardId !== "string" || body.cardId === "") {
      fail(res, 400, "Give a cardId to suspend or resume.");
      return;
    }
    const cards = projectStudyCards(repo.graph, repo.questions);
    const card = cards.find((c) => c.id === body.cardId);
    if (!card) {
      fail(res, 404, "That card is not in this repo's deck.");
      return;
    }
    const map = srsStore.getMap(repo.id);
    const prev = map.get(card.id) ?? createInitialProgress(card.id, card.factHash);
    const updated = { ...prev, suspended: Boolean(body.suspended) };
    srsStore.put(repo.id, updated);

    const nowMs = Date.now();
    const filter: Omit<DeckFilter, "state"> = {
      section: parseSection(body.section),
      subject: typeof body.subject === "string" && body.subject !== "" ? body.subject : undefined,
    };

    res.json({
      progress: updated,
      summary: summarizeDeck(cards, srsStore.getMap(repo.id), nowMs),
      nextCard: nextCardPayload(repo.id, cards, filter, nowMs),
    });
  }));

  app.get("/api/repos/:id/deck/export", handler((req, res) => {
    const repo = workspace.get(String(req.params["id"]));
    if (!repo) {
      fail(res, 404, "That repo is not open.");
      return;
    }
    const format = typeof req.query["format"] === "string" ? req.query["format"].toLowerCase() : "tsv";
    if (format !== "tsv" && format !== "apkg") {
      fail(res, 400, "Export format must be 'tsv' or 'apkg'.");
      return;
    }
    const cards = projectStudyCards(repo.graph, repo.questions);
    const map = srsStore.getMap(repo.id);
    const filtered = filterDeckCards(hydrateDeck(cards, map, Date.now()), {
      section: parseSection(req.query["section"]),
      subject: typeof req.query["subject"] === "string" && req.query["subject"] !== "" ? req.query["subject"] : undefined,
    })
      .filter((i) => !i.progress.suspended)
      .map((i) => i.card);

    const deckName = workspace.summarize(repo).name;
    const safeFile = deckName.replace(/[^A-Za-z0-9._-]+/g, "-") || "psq-deck";

    if (format === "tsv") {
      const body = exportAnkiTsv(filtered, deckName);
      res.setHeader("content-type", "text/tab-separated-values; charset=utf-8");
      res.setHeader("content-disposition", `attachment; filename="${safeFile}.tsv"`);
      res.send(body);
      return;
    }

    const apkg = exportAnkiApkg(filtered, deckName);
    res.setHeader("content-type", "application/octet-stream");
    res.setHeader("content-disposition", `attachment; filename="${safeFile}.apkg"`);
    res.send(Buffer.from(apkg));
  }));

  // -------------------------------------------------------------------------
  // M4: Async Hybrid Human-Readable Guide & Card Glosses
  // -------------------------------------------------------------------------

  const interpretInputFor = (repo: NonNullable<ReturnType<Workspace["get"]>>) => ({
    repoId: repo.id,
    repoName: workspace.summarize(repo).name,
    graphDigest: graphDigestOf(repo.graph),
    graph: repo.graph,
    cards: projectStudyCards(repo.graph, repo.questions),
  });

  app.get("/api/repos/:id/guide", handler((req, res) => {
    const repo = workspace.get(String(req.params["id"]));
    if (!repo) {
      fail(res, 404, "That repo is not open.");
      return;
    }
    const input = interpretInputFor(repo);
    const guide = interpretEngine.getGuide(input);
    res.json({ guide, status: interpretEngine.getStatus(repo.id) });
  }));

  app.get("/api/repos/:id/interpret/status", handler((req, res) => {
    const repo = workspace.get(String(req.params["id"]));
    if (!repo) {
      fail(res, 404, "That repo is not open.");
      return;
    }
    res.json({ status: interpretEngine.getStatus(repo.id) });
  }));

  app.post("/api/repos/:id/interpret/run", (req, res) => {
    const repo = workspace.get(String(req.params["id"]));
    if (!repo) {
      fail(res, 404, "That repo is not open.");
      return;
    }
    const body = (req.body ?? {}) as { force?: unknown; cloudPolish?: unknown; sync?: unknown };
    const input = interpretInputFor(repo);
    const runPromise = interpretEngine.run(input, {
      force: body.force === true,
      cloudPolish: body.cloudPolish === true,
    });

    if (body.sync === true) {
      void runPromise.then(
        (guide) => {
          res.json({ guide, status: interpretEngine.getStatus(repo.id) });
        },
        (err) => {
          fail(res, 500, err instanceof Error ? err.message : String(err));
        },
      );
      return;
    }

    // Async background run: return immediately with current verified guide + running status
    void runPromise.catch(() => undefined);
    const guide = interpretEngine.getGuide(input);
    res.status(202).json({ guide, status: interpretEngine.getStatus(repo.id) });
  });

  // -------------------------------------------------------------------------
  // M5: Grounded Task Packets & Post-Merge Refresh Hook
  // -------------------------------------------------------------------------

  const refreshRepo = (
    repo: NonNullable<ReturnType<Workspace["get"]>>,
    opts: { interpret?: boolean; cloudPolish?: boolean; skipReopen?: boolean },
  ) => {
    const nowMs = Date.now();
    const prevDigest = repo.sourceFingerprint;
    const prevDriftShapes = collectDrifts(repo.graph).length;
    const prevWarnings = repo.graph.warnings.length;
    const prevDeck = summarizeDeck(
      projectStudyCards(repo.graph, repo.questions),
      srsStore.getMap(repo.id),
      nowMs,
    );

    const updated = opts.skipReopen
      ? repo
      : workspace.open(repo.path, { seed: repo.seed, rows: repo.rows });
    const nextCards = projectStudyCards(updated.graph, updated.questions);
    const nextDeck = summarizeDeck(nextCards, srsStore.getMap(updated.id), nowMs);
    const nextDriftShapes = collectDrifts(updated.graph).length;
    const nextWarnings = updated.graph.warnings.length;
    const graphChanged = opts.skipReopen ? true : prevDigest !== updated.sourceFingerprint;

    let interpretQueued = false;
    if (opts.interpret !== false) {
      const input = interpretInputFor(updated);
      void interpretEngine
        .run(input, { force: false, cloudPolish: opts.cloudPolish === true })
        .catch(() => undefined);
      interpretQueued = true;
    }

    return {
      repo: workspace.summarize(updated),
      refreshedAt: new Date(nowMs).toISOString(),
      graphChanged,
      prevDigest,
      nextDigest: updated.sourceFingerprint,
      driftedShapes: nextDriftShapes,
      driftDelta: nextDriftShapes - prevDriftShapes,
      warnings: nextWarnings,
      warningsDelta: nextWarnings - prevWarnings,
      srs: {
        total: nextDeck.total,
        due: nextDeck.due,
        drifted: nextDeck.drifted,
        newlyDrifted: Math.max(0, nextDeck.drifted - prevDeck.drifted),
      },
      interpretQueued,
      interpretStatus: interpretEngine.getStatus(updated.id),
    };
  };

  app.get("/api/repos/:id/packet", handler((req, res) => {
    const repo = workspace.get(String(req.params["id"]));
    if (!repo) {
      fail(res, 404, "That repo is not open.");
      return;
    }
    const query = typeof req.query["query"] === "string" ? req.query["query"] : undefined;
    const rawMax = typeof req.query["maxChars"] === "string" ? Number(req.query["maxChars"]) : undefined;
    const maxChars = rawMax !== undefined && Number.isFinite(rawMax) ? rawMax : undefined;
    const packet = buildTaskPacket(repo, workspace.summarize(repo).name, { query, maxChars });
    res.json({ packet });
  }));

  app.post("/api/repos/:id/refresh", handler((req, res) => {
    const repo = workspace.get(String(req.params["id"]));
    if (!repo) {
      fail(res, 404, "That repo is not open.");
      return;
    }
    const body = (req.body ?? {}) as { interpret?: unknown; cloudPolish?: unknown };
    const result = refreshRepo(repo, {
      interpret: body.interpret !== false,
      cloudPolish: body.cloudPolish === true,
    });
    res.json(result);
  }));

  app.post("/api/repos/refresh-by-path", handler((req, res) => {
    const body = (req.body ?? {}) as {
      path?: unknown;
      name?: unknown;
      openIfMissing?: unknown;
      interpret?: unknown;
      cloudPolish?: unknown;
    };
    const rawPath = typeof body.path === "string" ? body.path.trim() : "";
    const rawName = typeof body.name === "string" ? body.name.trim() : "";
    if (!rawPath && !rawName) {
      fail(res, 400, "Give a repo `path` or `name` to refresh.");
      return;
    }

    const normalizedPath = rawPath ? resolve(rawPath) : null;
    const summaries = workspace.list();
    let matchedId: string | null = null;
    if (normalizedPath) {
      matchedId = summaries.find((s) => resolve(s.path) === normalizedPath)?.id ?? null;
    }
    if (!matchedId && rawName) {
      const byName = summaries.filter((s) => s.name === rawName);
      if (byName.length === 1) matchedId = byName[0]!.id;
    }

    let target = matchedId ? workspace.get(matchedId) : undefined;
    let openedFresh = false;
    if (!target && body.openIfMissing === true && normalizedPath) {
      target = workspace.open(normalizedPath);
      openedFresh = true;
    }
    if (!target) {
      fail(res, 404, "No indexed repo matched that path or name.");
      return;
    }

    const result = refreshRepo(target, {
      interpret: body.interpret !== false,
      cloudPolish: body.cloudPolish === true,
      skipReopen: openedFresh,
    });
    res.json(result);
  }));

  // -------------------------------------------------------------------------
  // Skill Pack Infographs: deterministic SKILL.md extraction + verified commentary
  // -------------------------------------------------------------------------

  app.get("/api/skills/packs", handler((_req, res) => {
    res.json({ packs: skillPackStore.list() });
  }));

  app.post("/api/skills/packs", handler((req, res) => {
    const body = (req.body ?? {}) as { path?: unknown };
    if (typeof body.path !== "string" || body.path.trim() === "") {
      fail(res, 400, "Give the path to a skill pack directory.");
      return;
    }
    const pack = skillPackStore.open(body.path.trim());
    res.status(201).json({ pack: summarizeSkillPack(pack) });
  }));

  app.get("/api/skills/packs/:id", handler((req, res) => {
    const id = String(req.params["id"]);
    const pack = skillPackStore.get(id);
    if (!pack) {
      fail(res, 404, "That skill pack is not open.");
      return;
    }
    const guide = skillInterpretEngine.getGuide(pack);
    res.json({ pack, guide, status: skillInterpretEngine.getStatus(pack.id) });
  }));

  app.post("/api/skills/packs/:id/refresh", handler((req, res) => {
    const id = String(req.params["id"]);
    const pack = skillPackStore.refresh(id);
    if (!pack) {
      fail(res, 404, "That skill pack is not open.");
      return;
    }
    const guide = skillInterpretEngine.getGuide(pack);
    res.json({ pack, guide, status: skillInterpretEngine.getStatus(pack.id) });
  }));

  app.get("/api/skills/packs/:id/interpret/status", handler((req, res) => {
    const id = String(req.params["id"]);
    const pack = skillPackStore.get(id);
    if (!pack) {
      fail(res, 404, "That skill pack is not open.");
      return;
    }
    res.json({ status: skillInterpretEngine.getStatus(pack.id) });
  }));

  app.post("/api/skills/packs/:id/interpret", (req, res) => {
    const id = String(req.params["id"]);
    const pack = skillPackStore.get(id);
    if (!pack) {
      fail(res, 404, "That skill pack is not open.");
      return;
    }
    const body = (req.body ?? {}) as { force?: unknown; cloudPolish?: unknown; sync?: unknown };
    const runPromise = skillInterpretEngine.run(pack, {
      force: body.force === true,
      cloudPolish: body.cloudPolish === true,
    });
    if (body.sync === true) {
      void runPromise.then(
        (guide) => {
          res.json({ guide, status: skillInterpretEngine.getStatus(pack.id) });
        },
        (err) => {
          fail(res, 500, err instanceof Error ? err.message : String(err));
        },
      );
      return;
    }
    void runPromise.catch(() => undefined);
    const guide = skillInterpretEngine.getGuide(pack);
    res.status(202).json({ guide, status: skillInterpretEngine.getStatus(pack.id) });
  });

  app.delete("/api/skills/packs/:id", handler((req, res) => {
    const id = String(req.params["id"]);
    if (!skillPackStore.close(id)) {
      fail(res, 404, "That skill pack is not open.");
      return;
    }
    res.json({ closed: true });
  }));

  // -------------------------------------------------------------------------
  // Intermittent Lesson Plan (ADR-005): deterministic FSRS decks over SkillPacks
  // -------------------------------------------------------------------------

  const parseDailyNewCap = (raw: unknown): number => {
    if (raw === undefined || raw === null || raw === "") return DEFAULT_DAILY_NEW_CAP;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) return DEFAULT_DAILY_NEW_CAP;
    return Math.min(50, Math.floor(n));
  };

  app.get("/api/skills/packs/:id/deck", handler((req, res) => {
    const pack = skillPackStore.get(String(req.params["id"]));
    if (!pack) {
      fail(res, 404, "That skill pack is not open.");
      return;
    }
    const nowMs = Date.now();
    const dailyNewCap = parseDailyNewCap(req.query["dailyNewCap"]);
    const { cards, stageByCardId } = projectSkillPackCards(pack);
    const progressMap = skillSrsStore.getMap(pack.id);
    const summary = summarizeDeck(cards, progressMap, nowMs);
    const { next, pacing } = selectNextLessonCard(cards, progressMap, nowMs, {
      dailyNewCap,
      stageByCardId,
    });
    res.json({
      summary,
      pacing,
      nextCard: next
        ? {
            ...next,
            previews: previewIntervals(next.progress, nowMs),
          }
        : null,
    });
  }));

  app.get("/api/skills/packs/:id/deck/cards", handler((req, res) => {
    const pack = skillPackStore.get(String(req.params["id"]));
    if (!pack) {
      fail(res, 404, "That skill pack is not open.");
      return;
    }
    const nowMs = Date.now();
    const { cards } = projectSkillPackCards(pack);
    const progressMap = skillSrsStore.getMap(pack.id);
    const rawState = typeof req.query["state"] === "string" ? req.query["state"] : undefined;
    const validStates = new Set(["new", "learning", "review", "relearning", "due", "drifted", "suspended"]);
    const filter: DeckFilter = {
      subject: typeof req.query["subject"] === "string" ? req.query["subject"] : undefined,
      state: rawState && validStates.has(rawState) ? (rawState as DeckFilter["state"]) : undefined,
      q: typeof req.query["q"] === "string" ? req.query["q"] : undefined,
    };
    const items = filterDeckCards(hydrateDeck(cards, progressMap, nowMs), filter);
    res.json({ total: items.length, cards: items });
  }));

  app.post("/api/skills/packs/:id/deck/check", handler((req, res) => {
    const pack = skillPackStore.get(String(req.params["id"]));
    if (!pack) {
      fail(res, 404, "That skill pack is not open.");
      return;
    }
    const body = (req.body ?? {}) as { cardId?: unknown; answer?: unknown };
    const cardId = typeof body.cardId === "string" ? body.cardId : "";
    const given = typeof body.answer === "string" ? body.answer : "";
    const { questions } = projectSkillPackCards(pack);
    const q = questions.find((x) => x.id === cardId);
    if (!q) {
      fail(res, 404, "That lesson card is not in this skill pack.");
      return;
    }
    const result = grade(q, given);
    res.json({ result, suggestedRating: result.correct ? 3 : 1 });
  }));

  app.post("/api/skills/packs/:id/deck/review", handler((req, res) => {
    const pack = skillPackStore.get(String(req.params["id"]));
    if (!pack) {
      fail(res, 404, "That skill pack is not open.");
      return;
    }
    const body = (req.body ?? {}) as {
      cardId?: unknown;
      rating?: unknown;
      given?: unknown;
      dailyNewCap?: unknown;
    };
    const cardId = typeof body.cardId === "string" ? body.cardId : "";
    if (!cardId) {
      fail(res, 400, "Provide a `cardId` to review.");
      return;
    }
    if (!isRating(body.rating)) {
      fail(res, 400, "Rating must be 1 (Again), 2 (Hard), 3 (Good), or 4 (Easy).");
      return;
    }
    const nowMs = Date.now();
    const dailyNewCap = parseDailyNewCap(body.dailyNewCap);
    const { questions, cards, stageByCardId } = projectSkillPackCards(pack);
    const card = cards.find((c) => c.id === cardId);
    const q = questions.find((x) => x.id === cardId);
    if (!card || !q) {
      fail(res, 404, "That lesson card is not in this skill pack.");
      return;
    }
    const progressMap = skillSrsStore.getMap(pack.id);
    const prev = progressMap.get(cardId) ?? createInitialProgress(cardId, card.factHash);
    if (prev.suspended) {
      fail(res, 409, "Suspended cards cannot be reviewed until resumed.");
      return;
    }
    const nextProgress = scheduleReview(prev, body.rating, nowMs, card.factHash);
    skillSrsStore.put(pack.id, nextProgress);

    const gradeResult = typeof body.given === "string" ? grade(q, body.given) : undefined;
    const summary = summarizeDeck(cards, progressMap, nowMs);
    const { next, pacing } = selectNextLessonCard(cards, progressMap, nowMs, {
      dailyNewCap,
      stageByCardId,
    });
    res.json({
      progress: nextProgress,
      gradeResult,
      summary,
      pacing,
      nextCard: next
        ? {
            ...next,
            previews: previewIntervals(next.progress, nowMs),
          }
        : null,
    });
  }));

  app.post("/api/skills/packs/:id/deck/suspend", handler((req, res) => {
    const pack = skillPackStore.get(String(req.params["id"]));
    if (!pack) {
      fail(res, 404, "That skill pack is not open.");
      return;
    }
    const body = (req.body ?? {}) as {
      cardId?: unknown;
      suspended?: unknown;
      dailyNewCap?: unknown;
    };
    const cardId = typeof body.cardId === "string" ? body.cardId : "";
    const { cards, stageByCardId } = projectSkillPackCards(pack);
    const card = cards.find((c) => c.id === cardId);
    if (!card) {
      fail(res, 404, "That lesson card is not in this skill pack.");
      return;
    }
    const nowMs = Date.now();
    const dailyNewCap = parseDailyNewCap(body.dailyNewCap);
    const progressMap = skillSrsStore.getMap(pack.id);
    const prev = progressMap.get(cardId) ?? createInitialProgress(cardId, card.factHash);
    const updated = { ...prev, suspended: Boolean(body.suspended) };
    skillSrsStore.put(pack.id, updated);
    const summary = summarizeDeck(cards, progressMap, nowMs);
    const { next, pacing } = selectNextLessonCard(cards, progressMap, nowMs, {
      dailyNewCap,
      stageByCardId,
    });
    res.json({
      progress: updated,
      summary,
      pacing,
      nextCard: next
        ? {
            ...next,
            previews: previewIntervals(next.progress, nowMs),
          }
        : null,
    });
  }));

  app.get("/api/skills/packs/:id/deck/export", handler((req, res) => {
    const pack = skillPackStore.get(String(req.params["id"]));
    if (!pack) {
      fail(res, 404, "That skill pack is not open.");
      return;
    }
    const format = typeof req.query["format"] === "string" ? req.query["format"].toLowerCase() : "tsv";
    if (format !== "tsv" && format !== "apkg") {
      fail(res, 400, "Format must be `tsv` or `apkg`.");
      return;
    }
    const { cards } = projectSkillPackCards(pack);
    const progressMap = skillSrsStore.getMap(pack.id);
    const activeCards = cards.filter((c) => !progressMap.get(c.id)?.suspended);
    const deckName = `psq::lesson::${pack.name}`;
    const safeName = pack.name.replace(/[^A-Za-z0-9._-]+/g, "_");
    if (format === "tsv") {
      const body = exportAnkiTsv(activeCards, deckName);
      res.setHeader("Content-Type", "text/tab-separated-values; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${safeName}-lesson-anki.tsv"`);
      res.send(body);
      return;
    }
    const apkg = exportAnkiApkg(activeCards, deckName);
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Content-Disposition", `attachment; filename="${safeName}-lesson.apkg"`);
    res.send(Buffer.from(apkg));
  }));

  // -------------------------------------------------------------------------
  // M6: Stack-Aware Abstract Practice Framing (deterministic + verified LLM)
  // -------------------------------------------------------------------------

  const repoPracticeInputFor = (repo: NonNullable<ReturnType<Workspace["get"]>>) => {
    const cards = projectStudyCards(repo.graph, repo.questions);
    return {
      targetId: repo.id,
      targetName: workspace.summarize(repo).name,
      digest: practiceDigestOf(cards),
      cards,
      graph: repo.graph,
    };
  };

  app.get("/api/repos/:id/practice", handler((req, res) => {
    const repo = workspace.get(String(req.params["id"]));
    if (!repo) {
      fail(res, 404, "That repo is not open.");
      return;
    }
    const input = repoPracticeInputFor(repo);
    const practice = repoPracticeEngine.getFramings(input);
    res.json({ practice, status: repoPracticeEngine.getStatus(repo.id) });
  }));

  app.post("/api/repos/:id/practice/run", (req, res) => {
    const repo = workspace.get(String(req.params["id"]));
    if (!repo) {
      fail(res, 404, "That repo is not open.");
      return;
    }
    const body = (req.body ?? {}) as { force?: unknown; cloudPolish?: unknown; sync?: unknown };
    const input = repoPracticeInputFor(repo);
    const runPromise = repoPracticeEngine.run(input, {
      force: body.force === true,
      cloudPolish: body.cloudPolish === true,
    });
    if (body.sync === true) {
      void runPromise.then(
        (practice) => res.json({ practice, status: repoPracticeEngine.getStatus(repo.id) }),
        (err) => fail(res, 500, err instanceof Error ? err.message : String(err)),
      );
      return;
    }
    void runPromise.catch(() => undefined);
    res.status(202).json({
      practice: repoPracticeEngine.getFramings(input),
      status: repoPracticeEngine.getStatus(repo.id),
    });
  });

  const skillPracticeInputFor = (pack: NonNullable<ReturnType<SkillPackStore["get"]>>) => {
    const { cards } = projectSkillPackCards(pack);
    return {
      targetId: pack.id,
      targetName: pack.name,
      digest: practiceDigestOf(cards),
      cards,
      pack,
    };
  };

  app.get("/api/skills/packs/:id/practice", handler((req, res) => {
    const pack = skillPackStore.get(String(req.params["id"]));
    if (!pack) {
      fail(res, 404, "That skill pack is not open.");
      return;
    }
    const input = skillPracticeInputFor(pack);
    const practice = skillPracticeEngine.getFramings(input);
    res.json({ practice, status: skillPracticeEngine.getStatus(pack.id) });
  }));

  app.post("/api/skills/packs/:id/practice/run", (req, res) => {
    const pack = skillPackStore.get(String(req.params["id"]));
    if (!pack) {
      fail(res, 404, "That skill pack is not open.");
      return;
    }
    const body = (req.body ?? {}) as { force?: unknown; cloudPolish?: unknown; sync?: unknown };
    const input = skillPracticeInputFor(pack);
    const runPromise = skillPracticeEngine.run(input, {
      force: body.force === true,
      cloudPolish: body.cloudPolish === true,
    });
    if (body.sync === true) {
      void runPromise.then(
        (practice) => res.json({ practice, status: skillPracticeEngine.getStatus(pack.id) }),
        (err) => fail(res, 500, err instanceof Error ? err.message : String(err)),
      );
      return;
    }
    void runPromise.catch(() => undefined);
    res.status(202).json({
      practice: skillPracticeEngine.getFramings(input),
      status: skillPracticeEngine.getStatus(pack.id),
    });
  });

  return { app, workspace };
}
