import { createHash } from "node:crypto";
import type { EntityGraph, SkillPack } from "@psq/schema";
import type { StudyCard } from "@psq/srs";
import { createHttpProvider, resolveInterpretConfig, type LlmProvider } from "./provider.js";
import { extractJsonObject } from "./shared.js";
import type { InterpretJobStatus, InterpretTier, RepoGuideStats } from "./types.js";
import { verifyCommentary } from "./verify.js";

/**
 * Stack-aware agentic re-interpretation layer for PSQ quizzes and lesson decks (M6).
 *
 * Smooths mechanical 1:1 extracted prompts into readable, concept-driven practice
 * relative to the languages and frameworks used in the target app, while keeping
 * deterministic grading 100% untouched (ADR-002):
 *
 *  1. `buildDeterministicPracticeCache()` produces an instant, verified zero-LLM
 *     abstract practice framing tailored to the detected stack.
 *  2. `PracticeFramingEngine.run()` optionally upgrades stale cards incrementally
 *     via a local or opt-in cloud LLM, gating every draft through
 *     `verifyPracticeFraming()` (answer-leakage check + STE/anti-slop + Rule 4).
 */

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

export interface PracticePersistence {
  load(targetId: string): PracticeFramingCache | null;
  save(targetId: string, cache: PracticeFramingCache): void;
}

export interface PracticeFramingInput {
  targetId: string;
  targetName: string;
  digest: string;
  cards: readonly StudyCard[];
  graph?: EntityGraph;
  pack?: SkillPack;
}

const PRACTICE_SYSTEM_PROMPT = [
  "You are a staff software engineer rewriting dry quiz prompts into clear, abstract programming practice.",
  "Teach idiomatic best practices for the stated language and framework instead of mechanical 1:1 trivia.",
  "Keep the question unambiguously solvable by the EXACT provided canonical answer.",
  "NEVER mention or hint at the canonical answer text inside framedPrompt.",
  "If a relation or mirror is marked inferred, keep it hedged (never claim an enforced DB constraint).",
  "Avoid filler words (delve, comprehensive, robust, leverages, seamless, holistic).",
  "Use crisp sentences under 28 words. Return ONLY valid JSON.",
].join(" ");

interface ConceptTemplate {
  concept: string;
  hint: string;
  takeaway: (stack: string) => string;
  reframe: (card: StudyCard, stack: string) => string;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function humanizeSlugOrIdent(raw: string): string {
  return raw
    .replace(/^(?:adr-\d+-|path-)/i, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stripTrailingQuestion(s: string): string {
  return s.trim().replace(/\?+$/, "").trim();
}

function compactText(s: string, maxLen: number): string {
  const clean = s.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  const cut = clean.slice(0, maxLen - 1);
  const sp = cut.lastIndexOf(" ");
  return `${(sp > maxLen * 0.6 ? cut.slice(0, sp) : cut).replace(/[,;:\s]+$/, "")}…`;
}

/**
 * Derive a readable stack/language label for a repo or skill pack.
 */
export function detectStackLens(
  graph?: EntityGraph,
  pack?: SkillPack,
  section?: StudyCard["section"],
): string {
  if (pack && !graph) {
    const hasGovernance = pack.skills.some((s) => s.kind === "adr" || s.kind === "golden-path");
    return hasGovernance ? "Architecture & Governance" : "Agentic Engineering Workflows";
  }
  if (!graph) return "Software Engineering";

  if (section === "client") {
    const hasReact = graph.serviceProfile?.frameworks.some((f) => /react/i.test(f.name));
    return hasReact ? "React / TypeScript" : "Frontend / TypeScript";
  }

  const langs = graph.serviceProfile?.languages.map((l) => l.name) ?? [];
  const fws = graph.serviceProfile?.frameworks.map((f) => f.name) ?? [];

  if (graph.provider === "efcore") {
    return "C# / EF Core";
  }
  if (graph.provider === "sqlite-ddl") {
    const hasTs = langs.some((l) => /typescript/i.test(l));
    return hasTs ? "TypeScript / Node / SQLite" : "Node / SQLite";
  }
  if (graph.provider === "fullstack") {
    if (section === "ds") return "TypeScript / API Contracts";
    const backend = langs.some((l) => /c#|csharp/i.test(l)) ? "C# / EF Core" : "Node / TypeScript";
    const frontend = fws.some((f) => /react/i.test(f)) ? "React" : "Web Client";
    return `${backend} + ${frontend}`;
  }

  if (langs.length > 0) {
    return [...langs.slice(0, 2), ...fws.slice(0, 1)].join(" / ");
  }
  return "Software Engineering";
}

function stackNote(stack: string, csharp: string, ts: string, fallback: string): string {
  if (/c#|ef core/i.test(stack)) return csharp;
  if (/typescript|node|react/i.test(stack)) return ts;
  return fallback;
}

const TEMPLATES: Record<string, ConceptTemplate> = {
  "fk-target": {
    concept: "Referential Ownership & Foreign-Key Design",
    hint: "Trace which parent aggregate owns the identity referenced by the child record.",
    takeaway: (stack) =>
      stackNote(
        stack,
        "In C# / EF Core, naming foreign keys after the principal entity lets conventions wire navigation properties cleanly and guards against orphan rows.",
        "In TypeScript / SQLite services without declared FKs, clear parent naming conventions are your primary defense against dangling references.",
        "Explicit parent ownership keeps relational boundaries predictable during writes and deletes.",
      ),
    reframe: (card, stack) => {
      const m = /^In\s+(\S+),\s+which entity does the foreign key\s+(\S+)\s+point to\??$/i.exec(
        card.prompt.trim(),
      );
      if (!m) return `In this ${stack} domain model, ${card.prompt.charAt(0).toLowerCase()}${card.prompt.slice(1)}`;
      const child = humanizeSlugOrIdent(m[1]!);
      const fk = m[2]!;
      return `In a ${stack} model, each ${child} record stores \`${fk}\` to link back to its parent aggregate. Which parent domain type owns that reference?`;
    },
  },
  cardinality: {
    concept: "Aggregate Cardinality & Ownership Boundaries",
    hint: "Identify whether the parent owns many children, one child, or shares a join table.",
    takeaway: (stack) =>
      stackNote(
        stack,
        "In EF Core, choosing one-to-many vs many-to-many determines join-table shape, query N+1 risk, and cascade rules.",
        "Modeling cardinality explicitly in TypeScript schemas prevents accidental array-vs-scalar mismatches across API boundaries.",
        "Accurate cardinality prevents over-fetching, duplicate rows, and subtle uniqueness bugs.",
      ),
    reframe: (card, stack) => {
      const m = /^What is the relationship between\s+([^\s?]+)\s+and\s+([^\s?]+)\??$/i.exec(card.prompt.trim());
      if (!m) return card.prompt;
      const a = humanizeSlugOrIdent(m[1]!);
      const b = humanizeSlugOrIdent(m[2]!);
      return `When modeling ${a} and ${b} in ${stack}, which cardinality captures how their records relate without introducing invalid duplicates?`;
    },
  },
  "delete-behavior": {
    concept: "Lifecycle Integrity & Delete-Behavior Policy",
    hint: "Think about what should happen to dependent rows when a parent record is removed.",
    takeaway: (stack) =>
      stackNote(
        stack,
        "In C# / EF Core, declaring `OnDelete(...)` explicitly makes data-retention rules auditable instead of relying on framework defaults.",
        "Defining explicit deletion semantics prevents orphaned child rows and unexpected cascading data loss.",
        "Explicit delete behavior turns hidden side effects into reviewable domain policy.",
      ),
    reframe: (card, stack) =>
      `To protect data integrity on removal in ${stack}, ${stripTrailingQuestion(card.prompt).replace(/^./, (c) => c.toLowerCase())}?`,
  },
  "not-a-property": {
    concept: "Entity Cohesion & Responsibility Boundaries",
    hint: "Spot which attribute belongs to a neighboring domain concept rather than this entity.",
    takeaway: (stack) =>
      stackNote(
        stack,
        "In C# domain models, keeping each EF entity cohesive stops god-classes from accumulating unrelated columns.",
        "In TypeScript / SQLite models, keeping tables focused on one concept simplifies validation and reduces migration churn.",
        "Tight entity boundaries keep schemas readable and reduce coupling across features.",
      ),
    reframe: (card, stack) => {
      const m = /^Which(?: of these)?(?: property)? is NOT (?:a property of|on)\s+([^\s?]+)\??$/i.exec(card.prompt.trim());
      if (!m) return card.prompt;
      const entity = humanizeSlugOrIdent(m[1]!);
      return `Keeping a ${stack} model cohesive means each type holds only its own attributes. Which field below does NOT belong on the ${entity} model?`;
    },
  },
  "optional-property": {
    concept: "Nullability Discipline & Optional State",
    hint: "Distinguish required invariants from fields that may legitimately be absent.",
    takeaway: (stack) =>
      stackNote(
        stack,
        "With C# nullable reference types and EF Core `IsRequired(false)`, marking only genuinely optional fields nullable eliminates defensive null checks.",
        "Under TypeScript `strictNullChecks`, narrowing optional fields at the boundary prevents runtime undefined errors.",
        "Treating nullability as part of the domain contract catches missing-data bugs at compile time.",
      ),
    reframe: (card, stack) =>
      `Under strict nullability in ${stack}, ${stripTrailingQuestion(card.prompt).replace(/^./, (c) => c.toLowerCase())}?`,
  },
  "field-drift": {
    concept: "API Contract vs. Storage Schema Drift",
    hint: "Find the persisted column that never appears under the same name on the boundary DTO.",
    takeaway: (stack) =>
      stackNote(
        stack,
        "In C# APIs, unmapped columns between EF entities and response DTOs either protect internal fields or hide silent mapper drift.",
        "In TypeScript / Node services, comparing SQLite DDL columns against Zod/TS transport shapes catches silent serialization gaps early.",
        "Auditing storage-to-DTO drift ensures boundary contracts stay intentional rather than accidental.",
      ),
    reframe: (card, stack) => {
      const m = /^(\S+)\s+mirrors\s+(\S+)\.\s+Which column of\s+\S+\s+has no field of that name on\s+\S+\??$/i.exec(
        card.prompt.trim(),
      );
      if (!m) return card.prompt;
      const dto = m[1]!;
      const table = humanizeSlugOrIdent(m[2]!);
      return `In ${stack}, a transport contract (\`${dto}\`) mirrors persisted ${table} storage, yet one column never crosses the boundary under the same name. Which column marks that contract gap?`;
    },
  },
  "dto-only-field": {
    concept: "Derived & Boundary-Only Contract Fields",
    hint: "Look for a field synthesized or renamed at the API layer with no direct storage column.",
    takeaway: (stack) =>
      stackNote(
        stack,
        "DTO-only properties in C# mark computed projections or renamed boundary fields that require explicit mapper coverage.",
        "In TypeScript services, fields present on a DTO but absent from SQLite tables signal computed values or snake_case-to-camelCase transforms.",
        "Knowing which DTO fields are synthetic prevents invalid write-back assumptions.",
      ),
    reframe: (card, stack) => {
      const m = /^Which field of\s+([^\s?]+)\s+has no column of that name in\s+([^\s?]+)\??$/i.exec(
        card.prompt.trim(),
      );
      if (!m) return card.prompt;
      const dto = m[1]!;
      const table = humanizeSlugOrIdent(m[2]!);
      return `API shapes often expose computed or renamed properties absent from storage. In ${stack}, which field on \`${dto}\` has no matching column in ${table} storage?`;
    },
  },
  "field-optional": {
    concept: "Strict Boundary Optionality",
    hint: "Identify the field callers or payloads may safely omit.",
    takeaway: (stack) =>
      stackNote(
        stack,
        "Explicit optionality on C# DTOs clarifies which inputs callers may omit without breaking deserialization.",
        "With TypeScript `strictNullChecks` and Zod `.optional()`, distinguishing optional from required fields keeps API validation honest.",
        "Minimal optional surfaces reduce branching in every downstream consumer.",
      ),
    reframe: (card, stack) =>
      `Designing lean ${stack} boundary types requires knowing what callers may omit. ${card.prompt}`,
  },
  "field-type": {
    concept: "Type-Safe Contract Design",
    hint: "Recall the concrete type enforced at the boundary.",
    takeaway: (stack) =>
      stackNote(
        stack,
        "Strong primitive and record types in C# catch serialization mismatches before requests reach storage.",
        "Exact TypeScript field types prevent silent string/number coercions across JSON boundaries.",
        "Precise field types turn runtime parsing bugs into compile-time feedback.",
      ),
    reframe: (card, stack) =>
      `Strong typing in ${stack} catches contract bugs early. ${card.prompt}`,
  },
  "sql-join": {
    concept: "Relational Join Correctness",
    hint: "Join child and parent tables on the foreign key without multiplying rows.",
    takeaway: () =>
      "Writing explicit `JOIN ... ON` clauses against normalized keys keeps relational reads accurate and index-friendly.",
    reframe: (card) =>
      `Practice writing a clean relational read query: ${card.prompt}`,
  },
  "sql-range": {
    concept: "Boundary-Safe Range Predicates",
    hint: "Watch inclusive (`>=`) vs exclusive (`<`) bounds so edge values are neither dropped nor double-counted.",
    takeaway: () =>
      "Half-open intervals (`>= lower AND < upper`) prevent off-by-one overlaps between adjacent buckets.",
    reframe: (card) =>
      `Apply half-open range filtering accurately: ${card.prompt}`,
  },
  "sql-null": {
    concept: "Three-Valued NULL Filtering in SQL",
    hint: "SQL `NULL` is never equal to `NULL`; always test absence with `IS NULL` / `IS NOT NULL`.",
    takeaway: () =>
      "Using `IS NULL` instead of `= NULL` avoids silently empty SQL result sets under three-valued logic.",
    reframe: (card) =>
      `Apply SQL three-valued logic safely: ${card.prompt}`,
  },
  "sql-group": {
    concept: "Deterministic SQL Aggregation",
    hint: "Group by the non-aggregated key and keep ordering explicit when comparing counts.",
    takeaway: () =>
      "Pairing `GROUP BY` with clear aliases and deterministic `ORDER BY` keeps aggregate queries reproducible.",
    reframe: (card) =>
      `Practice grouped aggregation with reproducible output: ${card.prompt}`,
  },
  "most-calls": {
    concept: "Frontend Data-Fetching Ownership",
    hint: "Spot which UI component concentrates the most backend network dependencies.",
    takeaway: (stack) =>
      stackNote(
        stack,
        "Knowing which view concentrates API calls helps prioritize caching and error boundaries.",
        "In React / TypeScript apps, components with heavy fetch fan-out are prime candidates for a dedicated data hook or client module.",
        "Tracking client call concentration reveals coupling hotspots before they slow UI refactors.",
      ),
    reframe: (card, stack) =>
      `Managing network coupling in ${stack} starts with spotting fan-out hotspots. ${card.prompt}`,
  },
  "lesson-summary-mcq": {
    concept: "Architectural Law & Workflow Selection",
    hint: "Match the engineering problem statement to the canonical law or workflow unit that owns it.",
    takeaway: () =>
      "Naming the exact ADR, golden path, or skill that governs a problem prevents ad-hoc workarounds from eroding system invariants.",
    reframe: (card) => {
      const m = /^Which\s+(ADR|golden path|principle|skill)\s+in\s+"[^"]+"\s+defines:\s+"(.+)"\?$/i.exec(
        card.prompt.trim(),
      );
      if (!m) return card.prompt;
      const kind = m[1]!;
      const body = compactText(m[2]!, 190);
      return `Engineering scenario: ${body} Which ${kind} establishes the standard practice for this situation?`;
    },
  },
  "lesson-guardrail-mcq": {
    concept: "Enforceable Engineering Guardrails",
    hint: "Connect the concrete non-negotiable constraint back to the rule or path that enforces it.",
    takeaway: () =>
      "Encoding guardrails in executable checks and named laws ensures critical invariants hold under time pressure.",
    reframe: (card) => {
      const m = /^Which\s+(ADR|golden path|principle|skill)\s+enforces this rule:\s+"(.+)"\?$/i.exec(
        card.prompt.trim(),
      );
      if (!m) return card.prompt;
      const kind = m[1]!;
      const rule = compactText(m[2]!, 190);
      return `Codebase guardrail in practice: "${rule}" — which ${kind} owns and enforces this invariant?`;
    },
  },
  "lesson-spec-mcq": {
    concept: "Formal State-Machine Verification Mapping",
    hint: "Match the user-facing golden path to the TLA+ state machine that proves its safety invariants.",
    takeaway: () =>
      "Pairing every critical user flow with a TLA+ state machine and a bug-catching broken config proves invariants before code ships.",
    reframe: (card) => {
      const m = /^Which TLA\+ formal spec module locks golden path "([^"]+)" \(([^)]+)\)\?$/i.exec(
        card.prompt.trim(),
      );
      if (!m) return card.prompt;
      const pathTitle = m[1]!;
      return `Before changing behavior on the "${pathTitle}" flow, which TLA+ state-machine module must you check and keep in sync with the code?`;
    },
  },
  "lesson-spec-token": {
    concept: "Formal Verification Traceability",
    hint: "Recall the TLA+ module name pinned to this golden path in the registry.",
    takeaway: () =>
      "Knowing the exact formal spec module lets you model-check state transitions before editing production code.",
    reframe: (card) => card.prompt,
  },
  "lesson-slug-token": {
    concept: "Canonical Artifact Naming",
    hint: "Recall the stable slug used to invoke or reference this unit.",
    takeaway: () =>
      "Stable slugs keep cross-references, drift locks, and spaced-repetition history intact as documentation evolves.",
    reframe: (card) => card.prompt,
  },
};

function defaultTemplateFor(card: StudyCard, stack: string): ConceptTemplate {
  if (card.section === "ds") {
    return {
      concept: "Data-Contract & Schema Alignment",
      hint: "Compare how stored schemas and boundary types represent this shape.",
      takeaway: () =>
        `Keeping ${stack} data structures aligned with storage prevents silent runtime mismatches.`,
      reframe: (c) => `In ${stack} boundary design: ${c.prompt}`,
    };
  }
  if (card.section === "client") {
    return {
      concept: "Client-to-API Wiring Discipline",
      hint: "Trace how UI components talk to backend routes.",
      takeaway: () =>
        `Clear client-to-route ownership in ${stack} prevents broken endpoints during API changes.`,
      reframe: (c) => `In ${stack} client architecture: ${c.prompt}`,
    };
  }
  return {
    concept: "Domain Modeling Fundamentals",
    hint: "Apply core relational and type-modeling principles to this schema fact.",
    takeaway: () =>
      `Understanding domain invariants in ${stack} reduces bugs when extending persistence or API layers.`,
    reframe: (c) => `In ${stack} domain modeling: ${c.prompt}`,
  };
}

/**
 * Deterministic verification gate for rewritten practice prompts (ADR-002 / Rule 5).
 *
 * Rejects any rewrite that:
 *  1. Leaks the canonical answer into `framedPrompt` when the raw prompt did not contain it.
 *  2. Fails `verifyCommentary()` (slop words, zero-width obfuscation, unhedged inferred claim,
 *     sentence length, or character cap).
 *  3. Drops required structure (`practiceConcept` or `teachingTakeaway` empty).
 */
export function verifyPracticeFraming(params: {
  rawPrompt: string;
  canonicalAnswer: string;
  framedPrompt: string;
  practiceConcept: string;
  teachingTakeaway: string;
  hasInferred: boolean;
  knownFiles?: ReadonlySet<string>;
  citations?: readonly string[];
}): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const framed = params.framedPrompt.trim();
  const concept = params.practiceConcept.trim();
  const takeaway = params.teachingTakeaway.trim();

  if (concept.length < 4 || concept.length > 90) {
    reasons.push("practiceConcept must be between 4 and 90 characters.");
  }
  if (takeaway.length < 12 || takeaway.length > 320) {
    reasons.push("teachingTakeaway must be between 12 and 320 characters.");
  }

  // Answer leakage guard: never allow an agentic rewrite to give away the canonical answer.
  const ans = params.canonicalAnswer.trim();
  if (ans.length >= 2) {
    const cleanedFramed = framed.replace(/[\u200B-\u200F\u2060\uFEFF\u00AD]/g, "");
    const re = new RegExp(`(?<![A-Za-z0-9_])${escapeRegex(ans)}(?![A-Za-z0-9_])`, "i");
    const rawAlreadyContained = re.test(params.rawPrompt);
    if (!rawAlreadyContained && re.test(cleanedFramed)) {
      reasons.push(`framedPrompt leaks the canonical answer ("${ans}").`);
    }
  }

  const promptVerdict = verifyCommentary({
    text: framed,
    citations: params.citations ?? [],
    knownFiles: params.knownFiles ?? new Set<string>(),
    hasInferred: params.hasInferred,
    maxChars: 420,
    maxSentenceWords: 38,
  });
  if (!promptVerdict.ok) {
    reasons.push(...promptVerdict.reasons.map((r) => `framedPrompt: ${r}`));
  }

  const takeawayVerdict = verifyCommentary({
    text: takeaway,
    citations: [],
    knownFiles: new Set<string>(),
    hasInferred: params.hasInferred,
    maxChars: 320,
    maxSentenceWords: 38,
  });
  if (!takeawayVerdict.ok) {
    reasons.push(...takeawayVerdict.reasons.map((r) => `teachingTakeaway: ${r}`));
  }

  return { ok: reasons.length === 0, reasons };
}

function isInferredCard(card: StudyCard): boolean {
  return /\binferred\b/i.test(card.rationale) || /\binferred\b/i.test(card.prompt);
}

function deterministicFramingFor(
  card: StudyCard,
  graph?: EntityGraph,
  pack?: SkillPack,
): PracticeCardFraming {
  const languageContext = detectStackLens(graph, pack, card.section);
  const tmpl = TEMPLATES[card.generator] ?? defaultTemplateFor(card, languageContext);
  const candidatePrompt = tmpl.reframe(card, languageContext);
  const takeaway = tmpl.takeaway(languageContext);

  const check = verifyPracticeFraming({
    rawPrompt: card.prompt,
    canonicalAnswer: card.canonicalAnswer,
    framedPrompt: candidatePrompt,
    practiceConcept: tmpl.concept,
    teachingTakeaway: takeaway,
    hasInferred: isInferredCard(card),
  });

  return {
    cardId: card.id,
    factHash: card.factHash,
    languageContext,
    practiceConcept: tmpl.concept,
    framedPrompt: check.ok ? candidatePrompt : card.prompt,
    teachingTakeaway: takeaway,
    conceptHint: tmpl.hint,
    tier: "deterministic",
    verified: true,
  };
}

function recomputeStats(
  cards: Record<string, PracticeCardFraming>,
  rejectedCount: number,
): RepoGuideStats {
  const values = Object.values(cards);
  const llmItems = values.filter((c) => c.tier !== "deterministic").length;
  return {
    totalItems: values.length,
    deterministicFallback: values.length - llmItems,
    llmItems,
    rejectedCount,
  };
}

export function buildDeterministicPracticeCache(
  input: PracticeFramingInput,
  nowIso = new Date().toISOString(),
): PracticeFramingCache {
  const stackLabel = detectStackLens(input.graph, input.pack);
  const cards: Record<string, PracticeCardFraming> = {};
  for (const card of input.cards) {
    cards[card.id] = deterministicFramingFor(card, input.graph, input.pack);
  }
  return {
    version: 1,
    targetId: input.targetId,
    targetName: input.targetName,
    stackLabel,
    digest: input.digest,
    updatedAt: nowIso,
    cards,
    stats: recomputeStats(cards, 0),
  };
}

export function mergePracticeCache(
  baseline: PracticeFramingCache,
  previous: PracticeFramingCache | null | undefined,
): PracticeFramingCache {
  if (!previous || !previous.cards) return baseline;
  const cards: Record<string, PracticeCardFraming> = {};
  for (const [id, base] of Object.entries(baseline.cards)) {
    const prev = previous.cards[id];
    cards[id] =
      prev &&
      prev.factHash === base.factHash &&
      prev.verified &&
      prev.tier !== "deterministic"
        ? prev
        : base;
  }
  return {
    ...baseline,
    updatedAt: previous.updatedAt || baseline.updatedAt,
    cards,
    stats: recomputeStats(cards, previous.stats?.rejectedCount ?? 0),
  };
}

/**
 * Build the structured user prompt sent to an agentic LLM for re-interpreting one card.
 */
export function buildAgenticPracticePrompt(
  card: StudyCard,
  languageContext: string,
  baseConcept: string,
): string {
  const payload = {
    languageContext,
    suggestedConcept: baseConcept,
    generator: card.generator,
    gradeMode: card.gradeMode,
    rawPrompt: card.prompt,
    choices: card.choices ?? null,
    canonicalAnswerDoNotReveal: card.canonicalAnswer,
    rationale: card.rationale,
    citation: card.citation,
    inferredFact: isInferredCard(card),
  };
  return [
    "Rewrite this PSQ quiz item into smoother, concept-driven abstract engineering practice for the given language/stack.",
    "Make the wording natural and readable rather than mechanical 1:1 entity trivia, while keeping the exact canonical answer uniquely right.",
    "NEVER include `canonicalAnswerDoNotReveal` inside `framedPrompt`.",
    "Return JSON: {",
    '  "practiceConcept": "Short named best-practice concept (<= 8 words)",',
    '  "framedPrompt": "Readable, scenario-framed practice question (<= 380 chars, no answer leak)",',
    '  "conceptHint": "One short mental-model cue without giving away the answer (<= 140 chars)",',
    '  "teachingTakeaway": "1-2 crisp sentences on why this best practice matters in this language (<= 260 chars)"',
    "}",
    `Facts JSON:\n${JSON.stringify(payload)}`,
  ].join("\n");
}

export class PracticeFramingEngine {
  private readonly provider: LlmProvider;
  private readonly persistence?: PracticePersistence;
  private readonly maxItemsPerRun: number;
  private readonly memory = new Map<string, PracticeFramingCache>();
  private readonly statuses = new Map<string, InterpretJobStatus>();
  private readonly activeJobs = new Map<string, Promise<PracticeFramingCache>>();

  constructor(options: {
    provider?: LlmProvider;
    persistence?: PracticePersistence;
    maxItemsPerRun?: number;
  } = {}) {
    const cfg = resolveInterpretConfig();
    this.provider = options.provider ?? createHttpProvider(cfg);
    this.persistence = options.persistence;
    this.maxItemsPerRun = options.maxItemsPerRun ?? cfg.maxItemsPerRun;
  }

  getStatus(targetId: string): InterpretJobStatus {
    return (
      this.statuses.get(targetId) ?? {
        state: this.provider.tierConfigured === "deterministic" ? "done" : "idle",
        tierConfigured: this.provider.tierConfigured,
        cloudAllowed: this.provider.cloudAllowed,
        completed: 0,
        total: 0,
        verifiedCount: 0,
        rejectedCount: 0,
        lastError: null,
        updatedAt: new Date().toISOString(),
      }
    );
  }

  getFramings(input: PracticeFramingInput): PracticeFramingCache {
    const baseline = buildDeterministicPracticeCache(input);
    const prev = this.memory.get(input.targetId) ?? this.persistence?.load(input.targetId) ?? null;
    const merged = mergePracticeCache(baseline, prev);
    this.memory.set(input.targetId, merged);

    if (!this.statuses.has(input.targetId)) {
      this.statuses.set(input.targetId, {
        state: this.provider.tierConfigured === "deterministic" ? "done" : "idle",
        tierConfigured: this.provider.tierConfigured,
        cloudAllowed: this.provider.cloudAllowed,
        completed: merged.stats.totalItems,
        total: merged.stats.totalItems,
        verifiedCount: merged.stats.totalItems,
        rejectedCount: merged.stats.rejectedCount,
        lastError: null,
        updatedAt: merged.updatedAt,
      });
    }
    return merged;
  }

  run(
    input: PracticeFramingInput,
    opts: { force?: boolean; cloudPolish?: boolean } = {},
  ): Promise<PracticeFramingCache> {
    const inflight = this.activeJobs.get(input.targetId);
    if (inflight) return inflight;
    const promise = this.execute(input, opts).finally(() => {
      this.activeJobs.delete(input.targetId);
    });
    this.activeJobs.set(input.targetId, promise);
    return promise;
  }

  private async askVerifiedRewrite(
    card: StudyCard,
    current: PracticeCardFraming,
    tier: "local" | "cloud",
  ): Promise<
    | { value: PracticeCardFraming; tier: InterpretTier }
    | { value: null; rejected: boolean; error?: string }
  > {
    const basePrompt = buildAgenticPracticePrompt(
      card,
      current.languageContext,
      current.practiceConcept,
    );
    let feedback = "";

    for (let attempt = 0; attempt < 2; attempt++) {
      const prompt = feedback
        ? `${basePrompt}\n\nYour previous draft failed verification:\n${feedback}\nFix every item and return ONLY valid JSON.`
        : basePrompt;
      try {
        const raw = await this.provider.complete({
          tier,
          system: PRACTICE_SYSTEM_PROMPT,
          prompt,
          maxTokens: 320,
        });
        const obj = extractJsonObject(raw);
        if (!obj) {
          feedback = "- Response was not valid JSON.";
          continue;
        }
        const practiceConcept =
          typeof obj["practiceConcept"] === "string" ? obj["practiceConcept"].trim() : "";
        const framedPrompt =
          typeof obj["framedPrompt"] === "string" ? obj["framedPrompt"].trim() : "";
        const teachingTakeaway =
          typeof obj["teachingTakeaway"] === "string" ? obj["teachingTakeaway"].trim() : "";
        const conceptHint =
          typeof obj["conceptHint"] === "string" && obj["conceptHint"].trim().length > 0
            ? obj["conceptHint"].trim()
            : current.conceptHint;

        const verdict = verifyPracticeFraming({
          rawPrompt: card.prompt,
          canonicalAnswer: card.canonicalAnswer,
          framedPrompt,
          practiceConcept,
          teachingTakeaway,
          hasInferred: isInferredCard(card),
        });
        if (!verdict.ok) {
          feedback = verdict.reasons.map((r) => `- ${r}`).join("\n");
          continue;
        }

        const usedTier: InterpretTier =
          this.provider.cloudAllowed &&
          (tier === "cloud" || this.provider.tierConfigured === "cloud")
            ? "cloud"
            : "local";
        return {
          tier: usedTier,
          value: {
            cardId: card.id,
            factHash: card.factHash,
            languageContext: current.languageContext,
            practiceConcept,
            framedPrompt,
            teachingTakeaway,
            conceptHint,
            tier: usedTier,
            verified: true,
          },
        };
      } catch (err) {
        return {
          value: null,
          rejected: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }
    return { value: null, rejected: true };
  }

  private async execute(
    input: PracticeFramingInput,
    opts: { force?: boolean; cloudPolish?: boolean },
  ): Promise<PracticeFramingCache> {
    const baseline = buildDeterministicPracticeCache(input);
    const prev = opts.force
      ? null
      : (this.memory.get(input.targetId) ?? this.persistence?.load(input.targetId) ?? null);
    let cache = mergePracticeCache(baseline, prev);
    this.memory.set(input.targetId, cache);

    if (this.provider.tierConfigured === "deterministic") {
      this.persistence?.save(input.targetId, cache);
      this.statuses.set(input.targetId, {
        state: "done",
        tierConfigured: "deterministic",
        cloudAllowed: false,
        completed: cache.stats.totalItems,
        total: cache.stats.totalItems,
        verifiedCount: cache.stats.totalItems,
        rejectedCount: cache.stats.rejectedCount,
        lastError: null,
        updatedAt: cache.updatedAt,
      });
      return cache;
    }

    const targetTier: "local" | "cloud" =
      this.provider.cloudAllowed && (opts.cloudPolish || this.provider.tierConfigured === "cloud")
        ? "cloud"
        : "local";

    const cardById = new Map(input.cards.map((c) => [c.id, c]));
    const ids = Object.keys(cache.cards)
      .filter((id) => {
        const cur = cache.cards[id]!;
        if (opts.force) return true;
        if (cur.tier === "deterministic") return true;
        if (targetTier === "cloud" && cur.tier !== "cloud") return true;
        return false;
      })
      .slice(0, this.maxItemsPerRun);

    let rejectedCount = cache.stats.rejectedCount;
    let lastError: string | null = null;
    let degraded = false;
    let processed = 0;

    const updateStatus = (state: InterpretJobStatus["state"]) => {
      this.statuses.set(input.targetId, {
        state,
        tierConfigured: this.provider.tierConfigured,
        cloudAllowed: this.provider.cloudAllowed,
        completed: processed,
        total: ids.length,
        verifiedCount: cache.stats.llmItems,
        rejectedCount,
        lastError,
        updatedAt: new Date().toISOString(),
      });
    };

    updateStatus("running");

    for (const id of ids) {
      const card = cardById.get(id);
      const cur = cache.cards[id];
      if (!card || !cur) continue;
      const res = await this.askVerifiedRewrite(card, cur, targetTier);
      processed += 1;
      if (res.value) {
        cache.cards[id] = res.value;
      } else if (res.rejected) {
        rejectedCount += 1;
      } else if (res.error) {
        degraded = true;
        lastError = res.error;
        updateStatus("degraded");
        break;
      }
      cache = {
        ...cache,
        updatedAt: new Date().toISOString(),
        stats: recomputeStats(cache.cards, rejectedCount),
      };
      this.memory.set(input.targetId, cache);
      updateStatus("running");
    }

    cache = {
      ...cache,
      updatedAt: new Date().toISOString(),
      stats: recomputeStats(cache.cards, rejectedCount),
    };
    this.memory.set(input.targetId, cache);
    this.persistence?.save(input.targetId, cache);
    updateStatus(degraded ? "degraded" : "done");
    return cache;
  }
}

export function practiceDigestOf(cards: readonly StudyCard[]): string {
  return createHash("sha256")
    .update(JSON.stringify(cards.map((c) => [c.id, c.factHash])))
    .digest("hex")
    .slice(0, 16);
}
