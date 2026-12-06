/**
 * Typed client for the psq API.
 *
 * Note what is absent: no answers, no reference queries. The server grades, so
 * the client never holds anything it could cheat with.
 */

import { errorFromResponse } from "./api-error";

export interface RepoSummary {
  id: string;
  path: string;
  name: string;
  contextName: string | null;
  entities: number;
  relations: number;
  questions: number;
  warnings: string[];
  seededRows: number;
  openedAt: string;
  /** Mirrors the server's `RepoSummary` (test/web-schema-drift.test.ts case 15); null when unknown. */
  coverage: Coverage | null;
  providerBasis: ProviderBasis | null;
  warningRecords: WarningRecord[] | null;
  serviceProfile: ServiceProfile | null;
}

export interface LayoutNode {
  name: string; x: number; y: number; width: number; height: number;
  level: number; degree: number; rowCount: number;
}
export interface LayoutEdge {
  id: string; from: string; to: string; label: string;
  required: boolean; inferred: boolean;
}
export interface Layout {
  nodes: LayoutNode[]; edges: LayoutEdge[]; width: number; height: number;
}

// Mirrored from packages/graph/src/layout3d.ts, deliberately: apps/web takes
// no workspace deps, so shapes the server sends are restated here by hand.
export type DistrictBasis = "namespace" | "dir" | "component" | "single";
export interface Layout3DNode {
  name: string; district: string; x: number; z: number;
  width: number; depth: number; height: number;
  tier: number; degree: number; rowCount: number;
}
export interface Layout3DDistrict {
  name: string; x: number; z: number; width: number; depth: number;
}
export interface Layout3DEdge {
  id: string; from: string; to: string; label: string;
  required: boolean; inferred: boolean;
  cardinality: "one-to-one" | "one-to-many" | "many-to-many";
}
export interface Layout3D {
  districtBasis: DistrictBasis;
  districts: Layout3DDistrict[];
  nodes: Layout3DNode[];
  edges: Layout3DEdge[];
  width: number; depth: number;
}

export type Section = "entity" | "client" | "ds" | "agent-entities" | "agent-client" | "agent-ds";

export interface PublicQuestion {
  id: string;
  section: Section;
  kind: "mcq" | "cloze" | "short" | "sql";
  gradeMode: "token" | "exec" | "choice";
  generator: string;
  prompt: string;
  choices?: string[];
  subjects: string[];
  templated?: boolean;
}

export interface GradeResult {
  questionId: string;
  correct: boolean;
  detail: string;
}

export interface AnswerOutcome {
  result: GradeResult;
  modelAnswer: string;
  rationale: string;
  done: boolean;
}

export interface QuizState {
  session: {
    id: string; repoId: string; total: number; index: number;
    correct: number; results: GradeResult[];
  };
  questions: PublicQuestion[];
  weakAreas: Array<{ subject: string; missed: number }>;
}

export interface EntityProperty {
  name: string; type: string; nullable: boolean; isPrimaryKey: boolean;
  isForeignKey: boolean; isNavigation: boolean; isCollection: boolean;
}
export interface Entity {
  name: string; file: string; tableName: string; dbSetName: string | null;
  keys: string[]; properties: EntityProperty[];
}
export interface Relation {
  id: string; principal: string; dependent: string;
  foreignKeyProperty: string | null; cardinality: string; required: boolean;
  deleteBehavior: string; deleteBehaviorSource: string; source: string;
}
export interface ClientCall {
  method: string; path: string; file: string; line: number;
  /** Nearest enclosing named function, or null at module scope. */
  enclosing: string | null;
  /** The matched route's raw "METHOD path", or null when unmatched. */
  matches: string | null;
  /** How psq matched the route; null exactly when `matches` is. */
  matchSource: FactSource | null;
  /**
   * Component keys (`UiComponent.key`) this call attributes to, sorted. Empty
   * when the call is genuinely unowned; two or more when a shared helper is
   * reached from several components.
   */
  components: string[];
  /** How psq attributed the components; null exactly when `components` is empty. */
  componentsSource: FactSource | null;
}
/**
 * The server calls this `Component`. Renamed here because a bare `Component`
 * in a React codebase reads as React's own component type at every call site.
 */
export interface UiComponent {
  key: string; name: string; file: string; line: number;
  source: FactSource;
}
export type ServiceKind = "api" | "web" | "worker" | "mcp" | "cli" | "desktop" | "mobile" | "library";
export interface DetectedFact {
  name: string; source: FactSource; evidence: string;
}
export interface ServiceKindFact {
  kind: ServiceKind; source: FactSource; evidence: string;
}
export interface DatabaseFact {
  engine: "sqlite" | "postgres" | "mssql" | "mysql" | "efcore";
  name: string; source: FactSource; evidence: string;
}
export interface ServiceProfile {
  languages: DetectedFact[];
  frameworks: DetectedFact[];
  kinds: ServiceKindFact[];
  databases: DatabaseFact[];
}
export interface EntityGraph {
  repo: string; provider: string; contextName: string | null;
  entities: Entity[]; relations: Relation[]; warnings: string[];
  clientCalls: ClientCall[]; components: UiComponent[];
  routes: Route[]; entityRefs: EntityRef[];
  warningRecords?: WarningRecord[];
  coverage?: Coverage;
  providerBasis?: ProviderBasis;
  serviceProfile?: ServiceProfile;
}

/*
 * Provenance types; mirror `@psq/schema` (P2a/P2b). test/web-schema-drift.test.ts
 * pins every one of them (cases 8-13). Kept as NAMED interfaces with
 * `;`-separated members and no nested object literals, because the drift
 * parser is brace-depth-naive.
 */
export type CoverageStatus = "complete" | "partial" | "not-read" | "none-found";
export type SkipReason =
  | "test-file" | "migrations" | "declaration" | "walk-limit" | "other-project" | "unreadable";
export type WarningCode =
  | "cs-unbalanced-body"
  | "cs-member-not-terminated"
  | "cs-type-header-not-terminated"
  | "cs-member-skipped"
  | "route-inherited-not-read"
  | "route-area-not-read"
  | "route-template-not-literal"
  | "route-action-name-not-literal"
  | "route-accept-verbs"
  | "route-verb-undecided"
  | "route-any-verb"
  | "route-conventional"
  | "route-template-invalid"
  | "route-action-name-undecided"
  | "route-minimal-api"
  | "type-ambiguous"
  | "cs-unreadable"
  | "dbcontext-election"
  | "dbset-type-missing"
  | "entity-no-key"
  | "dbcontext-empty"
  | "shape-mirror-ambiguous"
  | "tsconfig-diagnostic"
  | "tsconfig-references-partial"
  | "tsconfig-fallback-scan"
  | "walk-limit"
  | "no-schema"
  | "ddl-substitution-literal"
  | "ddl-candidate-failed"
  | "ddl-relation-ambiguous"
  | "shape-unresolved"
  | "route-regex"
  | "client-base-unreadable"
  | "client-call-ambiguous"
  | "ref-key-collision"
  | "ref-no-ast"
  | "node-root-ambiguous"
  | "two-entity-languages"
  | "shapes-unpaired"
  | "no-reader";
/** One `FacetCoverage.skipped` entry. */
export interface SkipEntry {
  why: SkipReason; count: number;
}
export interface FacetCoverage {
  status: CoverageStatus; readers: string[]; roots: string[]; filesRead: number;
  skipped: SkipEntry[]; reason: string | null;
}
/** Nine facets, in the schema's order. */
export interface Coverage {
  entities: FacetCoverage; relations: FacetCoverage; shapes: FacetCoverage;
  routes: FacetCoverage; clientCalls: FacetCoverage; components: FacetCoverage;
  entityRefs: FacetCoverage; calls: FacetCoverage; pairing: FacetCoverage;
}
/** What on disk decided `provider`. */
export interface ProviderBasis {
  csFiles: number; csprojFiles: number; tsFiles: number;
  testOnlyCs: number; testOnlyCsproj: number; testOnlyTs: number;
  packageJson: boolean; tsconfig: boolean;
}
/** The typed twin of one `warnings` string. */
export interface WarningRecord {
  code: WarningCode; file: string | null; line: number | null; about: string | null;
  text: string;
}

export interface ShapeField {
  name: string; type: string; baseType: string;
  optional: boolean; isCollection: boolean;
}
export interface Drift {
  entityOnly: string[];
  shapeOnly: string[];
  /** Both spellings, because a table and its DTO rarely agree on casing. */
  shared: Array<{ column: string; field: string }>;
}
export interface Shape {
  name: string; file: string; module: string | null;
  kind: "class" | "interface" | "type-alias" | "enum" | "zod";
  fields: ShapeField[]; members: string[];
  discriminator: string | null;
  mirrors: string | null;
  /** How psq paired it; null exactly when `mirrors` is. */
  mirrorSource: FactSource | null;
  /** Present only when the shape is paired; null otherwise. */
  drift: Drift | null;
}
/**
 * The method that serves a route; mirrors `Route.handler` in `@psq/schema`.
 * test/web-schema-drift.test.ts pins this interface and `Route` against the
 * schema. Optional on `Route` because the Express reader, and any older server,
 * omits it. Kept as a named interface (not inlined) so the drift parser, which
 * is brace-depth-naive, can read `Route`.
 */
export interface RouteHandler {
  type: string; method: string; file: string; line: number;
}
/**
 * How psq came to know a fact; mirrors `FactSource` in `@psq/schema`.
 * test/web-schema-drift.test.ts pins this union's members against the enum.
 */
export type FactSource = "fluent" | "attribute" | "declared" | "convention" | "inferred";
export interface Route {
  method: string; path: string; file: string; line: number;
  source: FactSource;
  handler?: RouteHandler;
}
export interface EntityRef {
  entity: string; file: string; line: number; type: string; method: string;
  via: "entityName" | "dbSetName";
  source: FactSource;
}
export interface EntitySearchHit {
  name: string; tableName: string; namespace: string | null; file: string;
  reasons: Array<{ field: string; matched: string; property: string | null }>;
}
export interface EntityRefsResult {
  entity: string; via: string | null;
  /** false = the repo has no such entity; distinct from known with zero refs. */
  known: boolean;
  refs: EntityRef[];
}

// Mirrored from packages/graph/src/areas.ts (GET /api/repos/:id/areas).
export interface AreaHandler { type: string; method: string; file: string }
export interface Area {
  key: string; label: string; basis: "route" | "handler-dir";
  /** Raw "METHOD path" strings. */
  routes: string[];
  handlers: AreaHandler[];
  /** Component keys homed here. */
  components: string[];
  entities: string[];
  /** The subset of `entities` also touched by another area. */
  sharedEntities: string[];
}
export interface AreaEdge {
  kind: "calls-route" | "touches-entity";
  from: string; to: string; evidence: string[];
}
export interface AreasResult {
  areas: Area[];
  unassigned: { routes: string[]; components: string[]; entities: string[] };
  edges: AreaEdge[];
  entityOwner: Record<string, string>;
}

// Mirrored from packages/graph/src/flow.ts (GET /api/repos/:id/flow).
export interface FlowStart { type: string; method: string; file?: string; line?: number }
export interface FlowNode {
  type: string; method: string; file: string; line: number;
  /** Calls from the start; 0 for the start itself. */
  depth: number;
  path: string[];
  /** The path here crosses an edge with several possible implementers. */
  ambiguous: boolean;
  entities: string[];
  unresolvedCalls: number;
}
export interface Flow {
  start: FlowStart; maxDepth: number; nodes: FlowNode[];
  entities: string[];
  /** The depth cap stopped the walk with methods still unreached. */
  truncated: boolean;
}
export interface RouteFlowResult {
  method: string; path: string;
  /** false = no route in the repo carries this method and path. */
  known: boolean;
  /** One per route with this key. `flow` is null when the route has no handler psq can see. */
  flows: Array<{ route: { file: string; line: number }; flow: Flow | null }>;
}

export { ApiError } from "./api-error";

/**
 * A hosted psq requires a bearer token on every /api call. It is entered once
 * by opening the page as `/#token=<t>` and lives in this browser afterwards.
 *
 * Storage is wrapped because a browser with site data blocked throws on the
 * property access itself, and a server with no token needs none of this to
 * work — no stored token means the exact request this app always sent.
 */
const TOKEN_KEY = "psq.token";

function storedToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

/**
 * Reads `#token=…` out of the URL, remembers it, and strips the fragment.
 *
 * A fragment is never sent to the server, so the token cannot land in an
 * access log on the way in. An empty value (`/#token=`) forgets the stored
 * one, which is how you sign out of a shared machine.
 */
export function adoptTokenFromFragment(): void {
  try {
    // The leading "#" must go: URLSearchParams would read it as part of the
    // first key and "#token" is not "token".
    const params = new URLSearchParams(location.hash.slice(1));
    const token = params.get("token");
    if (token === null) return;
    try {
      if (token === "") localStorage.removeItem(TOKEN_KEY);
      else localStorage.setItem(TOKEN_KEY, token);
    } catch {
      // Storage unavailable: the token simply is not remembered.
    }
    history.replaceState(null, "", location.pathname + location.search);
  } catch {
    // A malformed fragment must never stop the app from rendering.
  }
}

/** Shown on a 401, because "Request failed (401)" tells nobody what to do. */
const NEEDS_TOKEN =
  "This server requires a token. Open it once as /#token=<your PSQ_TOKEN>; " +
  "the token is then remembered in this browser.";

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const token = storedToken();
  const res = await fetch(path, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (!res.ok) throw errorFromResponse(res.status, body, NEEDS_TOKEN);
  return body as T;
}

export interface StudyCard {
  id: string;
  section: Section;
  kind: "mcq" | "cloze" | "short" | "sql";
  gradeMode: "token" | "exec" | "choice";
  generator: string;
  prompt: string;
  choices?: string[];
  sqlTemplate?: string;
  templated?: boolean;
  canonicalAnswer: string;
  rationale: string;
  subjects: string[];
  citation: string | null;
  factHash: string;
}

export interface CardProgress {
  cardId: string;
  state: "new" | "learning" | "review" | "relearning";
  dueAt: number;
  stability: number;
  difficulty: number;
  reps: number;
  lapses: number;
  lastReviewAt: number | null;
  factHash: string;
  suspended: boolean;
}

export interface IntervalPreview {
  rating: 1 | 2 | 3 | 4;
  label: "Again" | "Hard" | "Good" | "Easy";
  intervalMs: number;
  intervalText: string;
  nextState: "new" | "learning" | "review" | "relearning";
}

export interface StudyCardWithProgress {
  card: StudyCard;
  progress: CardProgress;
  due: boolean;
  drifted: boolean;
}

export interface NextStudyCard {
  card: StudyCard;
  progress: CardProgress;
  due: boolean;
  drifted: boolean;
  previews: IntervalPreview[];
}

export interface SectionDeckStats {
  total: number;
  due: number;
  newCount: number;
}

export interface DeckSummary {
  total: number;
  due: number;
  newCount: number;
  learning: number;
  review: number;
  drifted: number;
  suspended: number;
  mastered: number;
  bySection: Record<string, SectionDeckStats>;
  subjects: string[];
}

export interface DeckResponse {
  summary: DeckSummary;
  nextCard: NextStudyCard | null;
}

export interface DeckReviewResponse {
  progress: CardProgress;
  gradeResult?: { questionId: string; correct: boolean; detail: string };
  summary: DeckSummary;
  nextCard: NextStudyCard | null;
}

export type InterpretTier = "deterministic" | "local" | "cloud";
export type InterpretRunState = "idle" | "running" | "done" | "degraded";

export interface ExecutiveBrief {
  summary: string;
  architecture: string;
  hotspots: string[];
  blindSpots: string[];
  citations: string[];
  tier: InterpretTier;
  verified: boolean;
  factHash: string;
  updatedAt: string;
}

export interface AreaGuide {
  key: string;
  label: string;
  overview: string;
  entities: string[];
  routes: string[];
  components: string[];
  citations: string[];
  tier: InterpretTier;
  verified: boolean;
  factHash: string;
}

export interface EntityGuide {
  name: string;
  tableName: string;
  role: string;
  relationships: string;
  driftNote: string | null;
  citations: string[];
  hasInferred: boolean;
  tier: InterpretTier;
  verified: boolean;
  factHash: string;
}

export interface CardGloss {
  cardId: string;
  factHash: string;
  whyItMatters: string;
  mnemonic: string | null;
  citations: string[];
  hasInferred: boolean;
  tier: InterpretTier;
  verified: boolean;
}

export interface RepoGuideStats {
  totalItems: number;
  llmItems: number;
  deterministicFallback: number;
  rejectedCount: number;
}

export interface RepoGuideCache {
  version: 1;
  repoId: string;
  repoName: string;
  graphDigest: string;
  updatedAt: string;
  brief: ExecutiveBrief;
  areas: AreaGuide[];
  entities: Record<string, EntityGuide>;
  cardGlosses: Record<string, CardGloss>;
  stats: RepoGuideStats;
}

export interface InterpretJobStatus {
  state: InterpretRunState;
  tierConfigured: InterpretTier;
  cloudAllowed: boolean;
  completed: number;
  total: number;
  verifiedCount: number;
  rejectedCount: number;
  lastError: string | null;
  updatedAt: string | null;
}

export interface GuideResponse {
  guide: RepoGuideCache;
  status: InterpretJobStatus;
}

async function downloadFile(path: string, fallbackName: string): Promise<void> {
  const token = storedToken();
  const res = await fetch(path, {
    headers: token ? { authorization: `Bearer ${token}` } : undefined,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw errorFromResponse(res.status, text, NEEDS_TOKEN);
  }
  const blob = await res.blob();
  const disp = res.headers.get("content-disposition") ?? "";
  const match = /filename="([^"]+)"/.exec(disp);
  const filename = match?.[1] ?? fallbackName;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const api = {
  health: () => call<{ ok: boolean; repos: number }>("/api/health"),

  listRepos: () => call<{ repos: RepoSummary[] }>("/api/repos"),

  openRepo: (path: string, opts: { seed?: number; rows?: number } = {}) =>
    call<{ repo: RepoSummary }>("/api/repos", {
      method: "POST",
      body: JSON.stringify({ path, ...opts }),
    }),

  closeRepo: (id: string) =>
    call<{ closed: boolean }>(`/api/repos/${id}`, { method: "DELETE" }),

  graph: (id: string) => call<{ graph: EntityGraph }>(`/api/repos/${id}/graph`),

  search: (id: string, q: string) =>
    call<{ query: string; searched: string[]; hits: EntitySearchHit[] }>(
      `/api/repos/${id}/search?q=${encodeURIComponent(q)}`,
    ),

  refs: (id: string, entity: string) =>
    call<EntityRefsResult>(`/api/repos/${id}/refs?entity=${encodeURIComponent(entity)}`),

  areas: (id: string) => call<AreasResult>(`/api/repos/${id}/areas`),

  flow: (id: string, method: string, path: string) =>
    call<RouteFlowResult>(
      `/api/repos/${id}/flow?method=${encodeURIComponent(method)}&path=${encodeURIComponent(path)}`,
    ),

  layout: (id: string) => call<{ layout: Layout }>(`/api/repos/${id}/layout`),
  layout3d: (id: string) => call<{ layout3d: Layout3D }>(`/api/repos/${id}/layout3d`),

  questions: (id: string) =>
    call<{
      total: number;
      byGenerator: Record<string, number>;
      byKind: Record<string, number>;
      bySection: Record<string, number>;
      subjects: string[];
    }>(`/api/repos/${id}/questions`),

  shapes: (id: string) =>
    call<{ shapes: Shape[]; routes: Route[] }>(`/api/repos/${id}/shapes`),

  selftest: (id: string) =>
    call<{ ok: boolean; findings: Array<{ questionId: string; generator: string; problem: string }> }>(
      `/api/repos/${id}/selftest`,
    ),

  startQuiz: (id: string, n: number, opts: { seed?: number; sections?: Section[] } = {}) =>
    call<{ session: { id: string; total: number }; questions: PublicQuestion[] }>(
      `/api/repos/${id}/quiz`,
      { method: "POST", body: JSON.stringify({ n, ...opts }) },
    ),

  quizState: (sessionId: string) => call<QuizState>(`/api/quiz/${sessionId}`),

  answer: (sessionId: string, questionId: string, answer: string) =>
    call<AnswerOutcome>(`/api/quiz/${sessionId}/answer`, {
      method: "POST",
      body: JSON.stringify({ questionId, answer }),
    }),

  deck: (id: string, opts: { section?: Section; subject?: string } = {}) => {
    const params = new URLSearchParams();
    if (opts.section) params.set("section", opts.section);
    if (opts.subject) params.set("subject", opts.subject);
    const qs = params.toString();
    return call<DeckResponse>(`/api/repos/${id}/deck${qs ? `?${qs}` : ""}`);
  },

  deckCards: (
    id: string,
    opts: { section?: Section; subject?: string; state?: string; q?: string } = {},
  ) => {
    const params = new URLSearchParams();
    if (opts.section) params.set("section", opts.section);
    if (opts.subject) params.set("subject", opts.subject);
    if (opts.state) params.set("state", opts.state);
    if (opts.q) params.set("q", opts.q);
    const qs = params.toString();
    return call<{ total: number; cards: StudyCardWithProgress[] }>(
      `/api/repos/${id}/deck/cards${qs ? `?${qs}` : ""}`,
    );
  },

  checkDeckCard: (id: string, cardId: string, given: string) =>
    call<{
      result: { questionId: string; correct: boolean; detail: string };
      suggestedRating: 1 | 2 | 3 | 4;
    }>(`/api/repos/${id}/deck/check`, {
      method: "POST",
      body: JSON.stringify({ cardId, given }),
    }),

  reviewDeckCard: (
    id: string,
    body: { cardId: string; rating: 1 | 2 | 3 | 4; given?: string; section?: Section; subject?: string },
  ) =>
    call<DeckReviewResponse>(`/api/repos/${id}/deck/review`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  suspendDeckCard: (
    id: string,
    body: { cardId: string; suspended: boolean; section?: Section; subject?: string },
  ) =>
    call<{ progress: CardProgress; summary: DeckSummary; nextCard: NextStudyCard | null }>(
      `/api/repos/${id}/deck/suspend`,
      { method: "POST", body: JSON.stringify(body) },
    ),

  exportDeck: (id: string, format: "tsv" | "apkg", opts: { section?: Section; subject?: string } = {}) => {
    const params = new URLSearchParams({ format });
    if (opts.section) params.set("section", opts.section);
    if (opts.subject) params.set("subject", opts.subject);
    return downloadFile(`/api/repos/${id}/deck/export?${params.toString()}`, `psq-deck.${format}`);
  },

  guide: (id: string) => call<GuideResponse>(`/api/repos/${id}/guide`),

  interpretStatus: (id: string) =>
    call<{ status: InterpretJobStatus }>(`/api/repos/${id}/interpret/status`),

  runInterpret: (id: string, opts: { force?: boolean; cloudPolish?: boolean } = {}) =>
    call<GuideResponse>(`/api/repos/${id}/interpret/run`, {
      method: "POST",
      body: JSON.stringify(opts),
    }),

  listSkillPacks: () => call<{ packs: SkillPackSummary[] }>("/api/skills/packs"),

  openSkillPack: (path: string) =>
    call<{ pack: SkillPackSummary }>("/api/skills/packs", {
      method: "POST",
      body: JSON.stringify({ path }),
    }),

  getSkillPack: (id: string) => call<SkillPackDetailResponse>(`/api/skills/packs/${id}`),

  refreshSkillPack: (id: string) =>
    call<SkillPackDetailResponse>(`/api/skills/packs/${id}/refresh`, { method: "POST" }),

  interpretSkillPack: (id: string, opts: { force?: boolean; cloudPolish?: boolean } = {}) =>
    call<{ guide: SkillPackGuideCache; status: InterpretJobStatus }>(
      `/api/skills/packs/${id}/interpret`,
      { method: "POST", body: JSON.stringify(opts) },
    ),

  skillInterpretStatus: (id: string) =>
    call<{ status: InterpretJobStatus }>(`/api/skills/packs/${id}/interpret/status`),

  closeSkillPack: (id: string) =>
    call<{ closed: boolean }>(`/api/skills/packs/${id}`, { method: "DELETE" }),

  skillDeck: (id: string, opts: { dailyNewCap?: number } = {}) => {
    const qs = opts.dailyNewCap !== undefined ? `?dailyNewCap=${opts.dailyNewCap}` : "";
    return call<SkillLessonDeckResponse>(`/api/skills/packs/${id}/deck${qs}`);
  },

  checkSkillDeckCard: (id: string, cardId: string, answer: string) =>
    call<{ result: GradeResult; suggestedRating: 1 | 2 | 3 | 4 }>(
      `/api/skills/packs/${id}/deck/check`,
      { method: "POST", body: JSON.stringify({ cardId, answer }) },
    ),

  reviewSkillDeckCard: (
    id: string,
    body: { cardId: string; rating: 1 | 2 | 3 | 4; given?: string; dailyNewCap?: number },
  ) =>
    call<SkillLessonDeckResponse & { progress: CardProgress; gradeResult?: GradeResult }>(
      `/api/skills/packs/${id}/deck/review`,
      { method: "POST", body: JSON.stringify(body) },
    ),

  suspendSkillDeckCard: (
    id: string,
    cardId: string,
    suspended: boolean,
    dailyNewCap?: number,
  ) =>
    call<SkillLessonDeckResponse & { progress: CardProgress }>(
      `/api/skills/packs/${id}/deck/suspend`,
      { method: "POST", body: JSON.stringify({ cardId, suspended, dailyNewCap }) },
    ),

  exportSkillDeck: (id: string, format: "tsv" | "apkg", filename = `psq-lesson.${format}`) =>
    downloadFile(`/api/skills/packs/${id}/deck/export?format=${format}`, filename),

  repoPractice: (id: string) => call<PracticeResponse>(`/api/repos/${id}/practice`),

  runRepoPractice: (
    id: string,
    opts: { force?: boolean; cloudPolish?: boolean; sync?: boolean } = {},
  ) =>
    call<PracticeResponse>(`/api/repos/${id}/practice/run`, {
      method: "POST",
      body: JSON.stringify(opts),
    }),

  skillPractice: (id: string) => call<PracticeResponse>(`/api/skills/packs/${id}/practice`),

  runSkillPractice: (
    id: string,
    opts: { force?: boolean; cloudPolish?: boolean; sync?: boolean } = {},
  ) =>
    call<PracticeResponse>(`/api/skills/packs/${id}/practice/run`, {
      method: "POST",
      body: JSON.stringify(opts),
    }),
};

export interface PracticeCardFraming {
  cardId: string;
  factHash: string;
  languageContext: string;
  practiceConcept: string;
  framedPrompt: string;
  teachingTakeaway: string;
  conceptHint: string;
  tier: InterpretTier;
  verified: boolean;
}

export interface PracticeFramingCache {
  version: 1;
  targetId: string;
  targetName: string;
  stackLabel: string;
  digest: string;
  updatedAt: string;
  cards: Record<string, PracticeCardFraming>;
  stats: RepoGuideStats;
}

export interface PracticeResponse {
  practice: PracticeFramingCache;
  status: InterpretJobStatus;
}

export interface LessonPacing {
  dailyNewCap: number;
  introducedToday: number;
  remainingNewToday: number;
  capped: boolean;
}

export interface SkillLessonDeckResponse {
  summary: DeckSummary;
  pacing: LessonPacing;
  nextCard: NextStudyCard | null;
}

// ---------------------------------------------------------------------------
// Skill Pack Infographs (separate from EntityGraph; zero overlap with drift pins)
// ---------------------------------------------------------------------------

export type SkillCategory =
  | "verify"
  | "workflow"
  | "understand"
  | "design"
  | "principle"
  | "governance"
  | "general";

export type SkillKind = "skill" | "principle" | "adr" | "golden-path";

export type SkillFactSource = "declared" | "inferred";

export type SkillWarningCode =
  | "missing-frontmatter"
  | "missing-description"
  | "broken-link"
  | "duplicate-slug"
  | "unreadable-file"
  | "no-skills-found";

export interface SkillWarning {
  code: SkillWarningCode;
  file: string | null;
  line: number | null;
  about: string | null;
  text: string;
}

export interface SkillFrontmatter {
  name: string | null;
  description: string | null;
  disableModelInvocation: boolean | null;
  icon: string | null;
  color: string | null;
  category: string | null;
}

export interface SkillSection {
  heading: string;
  level: number;
  line: number;
  bullets: string[];
  excerpt: string;
}

export interface SkillCodeBlock {
  lang: string;
  line: number;
  snippet: string;
}

export interface SkillLink {
  label: string;
  target: string;
  exists: boolean;
  line: number;
}

export interface SkillDoc {
  slug: string;
  title: string;
  kind: SkillKind;
  category: SkillCategory;
  categorySource: SkillFactSource;
  file: string;
  lineCount: number;
  wordCount: number;
  frontmatter: SkillFrontmatter;
  summary: string;
  paragraphs: string[];
  triggers: string[];
  guardrails: string[];
  sections: SkillSection[];
  codeBlocks: SkillCodeBlock[];
  relatedSkills: string[];
  linkedFiles: SkillLink[];
  factHash: string;
}

export interface SkillCategorySummary {
  category: SkillCategory;
  count: number;
}

export interface SkillPack {
  kind: "skill-pack";
  id: string;
  name: string;
  root: string;
  digest: string;
  extractedAt: string;
  skills: SkillDoc[];
  categories: SkillCategorySummary[];
  warnings: SkillWarning[];
}

export interface SkillPackSummary {
  id: string;
  name: string;
  root: string;
  digest: string;
  skillCount: number;
  principleCount: number;
  warningCount: number;
  categories: SkillCategorySummary[];
}

export interface SkillCardCommentary {
  slug: string;
  factHash: string;
  tagline: string;
  whenToUse: string;
  keyTakeaways: string[];
  watchOut: string | null;
  citations: string[];
  tier: InterpretTier;
  verified: boolean;
}

export interface SkillPackGuideCache {
  version: 1;
  packId: string;
  packName: string;
  packDigest: string;
  updatedAt: string;
  cards: Record<string, SkillCardCommentary>;
  stats: RepoGuideStats;
}

export interface SkillPackDetailResponse {
  pack: SkillPack;
  guide: SkillPackGuideCache;
  status: InterpretJobStatus;
}
