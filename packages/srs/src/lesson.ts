import { createHash } from "node:crypto";
import { DEFAULT_SEED, rng } from "@psq/quiz";
import type { Question, SkillDoc, SkillKind, SkillPack } from "@psq/schema";
import {
  canonicalAnswerOf,
  isCardDrifted,
  isCardDue,
  type StudyCard,
  type StudyCardWithProgress,
} from "./cards.js";
import { createInitialProgress, type CardProgress } from "./fsrs.js";

/**
 * Deterministic projection of `SkillPack` items (SKILL.md, ADRs, Golden Paths)
 * into failable, zero-LLM-graded `Question[]` and FSRS-5 `StudyCard[]` with
 * intermittent daily lesson pacing (ADR-002, ADR-005).
 */

export const DEFAULT_DAILY_NEW_CAP = 3;

export const LESSON_STAGE_ORDER: readonly SkillKind[] = [
  "principle",
  "adr",
  "golden-path",
  "skill",
];

export interface LessonPacing {
  dailyNewCap: number;
  introducedToday: number;
  remainingNewToday: number;
  capped: boolean;
}

export interface LessonSelectOptions {
  dailyNewCap?: number;
  stageByCardId?: ReadonlyMap<string, SkillKind>;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function utcDayIndex(ms: number): number {
  return Math.floor(ms / DAY_MS);
}

function stableId(prefix: string, slug: string, salt: string): string {
  const h = createHash("sha256").update(`${prefix}:${slug}:${salt}`).digest("hex").slice(0, 8);
  return `lesson.${prefix}.${slug}.${h}`;
}

function truncateText(s: string, maxLen: number): string {
  const clean = s.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  const cut = clean.slice(0, maxLen - 1);
  const sp = cut.lastIndexOf(" ");
  return `${(sp > maxLen * 0.6 ? cut.slice(0, sp) : cut).replace(/[,;:\s]+$/, "")}…`;
}

function pickDistractors<T>(
  pool: readonly T[],
  exclude: string,
  labelOf: (item: T) => string,
  count: number,
  rand: () => number,
): string[] {
  const seen = new Set<string>([exclude.toLowerCase()]);
  const candidates: string[] = [];
  for (const item of pool) {
    const label = labelOf(item).trim();
    if (!label) continue;
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push(label);
  }
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = candidates[i]!;
    candidates[i] = candidates[j]!;
    candidates[j] = tmp;
  }
  return candidates.slice(0, count);
}

function buildChoiceQuestion(params: {
  id: string;
  generator: string;
  prompt: string;
  answer: string;
  distractors: string[];
  rationale: string;
  subjects: string[];
  rand: () => number;
}): Question | null {
  if (params.distractors.length < 2) return null;
  const choices = [params.answer, ...params.distractors.slice(0, 3)];
  for (let i = choices.length - 1; i > 0; i--) {
    const j = Math.floor(params.rand() * (i + 1));
    const tmp = choices[i]!;
    choices[i] = choices[j]!;
    choices[j] = tmp;
  }
  const answerIndex = choices.indexOf(params.answer);
  if (answerIndex < 0) return null;
  return {
    id: params.id,
    section: "agent-ds",
    kind: "mcq",
    gradeMode: "choice",
    generator: params.generator,
    prompt: params.prompt,
    choices,
    answerIndex,
    rationale: params.rationale,
    subjects: params.subjects,
  };
}

function redactSlug(text: string, doc: SkillDoc): string {
  const escapedSlug = doc.slug.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const escapedTitle = doc.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text
    .replace(new RegExp(`\\b${escapedSlug}\\b`, "gi"), "[this unit]")
    .replace(new RegExp(escapedTitle, "gi"), "[this unit]");
}

/**
 * Deterministically generate failable `Question[]` from an extracted `SkillPack`.
 * Every fact comes strictly from `SkillPack` (ADR-002); zero LLM calls.
 */
export function projectSkillPackQuestions(
  pack: SkillPack,
  seed: number = DEFAULT_SEED,
): Question[] {
  const generator = rng(seed);
  const rand = () => generator.next();
  const docs = [...pack.skills].sort((a, b) => a.slug.localeCompare(b.slug));
  const out: Question[] = [];
  const usedPrompts = new Set<string>();

  const pushUnique = (q: Question | null): void => {
    if (!q) return;
    if (usedPrompts.has(q.prompt)) return;
    usedPrompts.add(q.prompt);
    out.push(q);
  };

  for (const doc of docs) {
    const subjects = [doc.slug, doc.category, doc.kind];
    const kindLabel =
      doc.kind === "adr"
        ? "ADR"
        : doc.kind === "golden-path"
          ? "golden path"
          : doc.kind === "principle"
            ? "principle"
            : "skill";

    // 1. Identify unit by its extracted summary (MCQ when >= 3 docs exist)
    const rawSummary = doc.summary || doc.frontmatter.description || "";
    if (rawSummary.length >= 16 && docs.length >= 3) {
      const clue = truncateText(redactSlug(rawSummary, doc), 170);
      const distractors = pickDistractors(docs, doc.slug, (d) => d.slug, 3, rand);
      pushUnique(
        buildChoiceQuestion({
          id: stableId("summary", doc.slug, doc.factHash),
          generator: "lesson-summary-mcq",
          prompt: `Which ${kindLabel} in "${pack.name}" defines: "${clue}"?`,
          answer: doc.slug,
          distractors,
          rationale: `${doc.slug} (${doc.file}): ${truncateText(rawSummary, 220)}`,
          subjects,
          rand,
        }),
      );
    }

    // 2. Guardrail / law ownership (MCQ when >= 3 docs exist)
    const guardrail = doc.guardrails.find((g) => g.trim().length >= 14);
    if (guardrail && docs.length >= 3) {
      const clue = truncateText(redactSlug(guardrail, doc), 170);
      const distractors = pickDistractors(docs, doc.slug, (d) => d.slug, 3, rand);
      pushUnique(
        buildChoiceQuestion({
          id: stableId("guardrail", doc.slug, guardrail),
          generator: "lesson-guardrail-mcq",
          prompt: `Which ${kindLabel} enforces this rule: "${clue}"?`,
          answer: doc.slug,
          distractors,
          rationale: `Recorded in ${doc.file} under ${doc.title}.`,
          subjects,
          rand,
        }),
      );
    }

    // 3. Golden-path formal spec / owner file recall (token or MCQ)
    if (doc.kind === "golden-path") {
      const tlaLink = doc.linkedFiles.find((l) => l.target.endsWith(".tla"));
      if (tlaLink) {
        const moduleName = tlaLink.label.replace(/\.tla$/i, "");
        const distractors = pickDistractors(
          docs.filter((d) => d.kind === "golden-path"),
          moduleName,
          (d) =>
            (d.linkedFiles.find((l) => l.target.endsWith(".tla"))?.label ?? "").replace(/\.tla$/i, ""),
          3,
          rand,
        );
        if (distractors.length >= 2) {
          pushUnique(
            buildChoiceQuestion({
              id: stableId("spec", doc.slug, moduleName),
              generator: "lesson-spec-mcq",
              prompt: `Which TLA+ formal spec module locks golden path "${doc.title}" (${doc.slug})?`,
              answer: moduleName,
              distractors,
              rationale: `Registry ${doc.file} pairs ${doc.slug} with ${tlaLink.target}.`,
              subjects,
              rand,
            }),
          );
        } else {
          pushUnique({
            id: stableId("spec-tok", doc.slug, moduleName),
            section: "agent-ds",
            kind: "cloze",
            gradeMode: "token",
            generator: "lesson-spec-token",
            prompt: `Name the TLA+ formal spec module that locks golden path "${doc.title}" (${doc.slug}).`,
            answers: [moduleName],
            aliases: [[tlaLink.label, tlaLink.target]],
            rationale: `Registry ${doc.file} maps ${doc.slug} to ${tlaLink.target}.`,
            subjects,
          });
        }
      }
    }

    // 4. Single-doc / small-pack fallback: deterministic cloze on slug from file path
    if (docs.length < 3) {
      pushUnique({
        id: stableId("slug-tok", doc.slug, doc.file),
        section: "agent-ds",
        kind: "cloze",
        gradeMode: "token",
        generator: "lesson-slug-token",
        prompt: `What is the canonical slug of the ${kindLabel} defined in "${doc.file}" (${doc.title})?`,
        answers: [doc.slug],
        aliases: [[`/${doc.slug}`, doc.title]],
        rationale: `${doc.file}: ${truncateText(rawSummary || doc.title, 200)}`,
        subjects,
      });
    }
  }

  return out;
}

/**
 * Project a `SkillPack` into FSRS-ready `StudyCard`s with `factHash` bound to
 * both the generated question and the underlying source `SkillDoc.factHash`.
 */
export function projectSkillPackCards(
  pack: SkillPack,
  seed: number = DEFAULT_SEED,
): { questions: Question[]; cards: StudyCard[]; stageByCardId: Map<string, SkillKind> } {
  const questions = projectSkillPackQuestions(pack, seed);
  const docBySlug = new Map(pack.skills.map((s) => [s.slug, s]));
  const stageByCardId = new Map<string, SkillKind>();

  const cards: StudyCard[] = questions.map((q) => {
    const slug = q.subjects[0] ?? "";
    const doc = docBySlug.get(slug);
    const canonicalAnswer = canonicalAnswerOf(q);
    const factHash = createHash("sha256")
      .update(JSON.stringify([q.prompt, canonicalAnswer, q.rationale, doc?.factHash ?? ""]))
      .digest("hex")
      .slice(0, 16);
    if (doc) stageByCardId.set(q.id, doc.kind);
    return {
      id: q.id,
      section: q.section,
      kind: q.kind,
      gradeMode: q.gradeMode,
      generator: q.generator,
      prompt: q.prompt,
      choices: q.choices,
      canonicalAnswer,
      rationale: q.rationale,
      subjects: q.subjects,
      citation: doc?.file ?? null,
      factHash,
    };
  });

  return { questions, cards, stageByCardId };
}

/**
 * Compute intermittent lesson-plan daily pacing from FSRS card progress.
 */
export function computeLessonPacing(
  cards: readonly StudyCard[],
  progressMap: ReadonlyMap<string, CardProgress>,
  nowMs: number,
  dailyNewCap: number = DEFAULT_DAILY_NEW_CAP,
): LessonPacing {
  const cap = Math.max(0, Math.floor(dailyNewCap));
  const today = utcDayIndex(nowMs);
  const validIds = new Set(cards.map((c) => c.id));
  let introducedToday = 0;

  for (const [id, p] of progressMap.entries()) {
    if (!validIds.has(id)) continue;
    if (p.reps <= 0) continue;
    const intro = p.introducedAt ?? p.lastReviewAt;
    if (intro !== null && intro !== undefined && utcDayIndex(intro) === today) {
      introducedToday += 1;
    }
  }

  const remainingNewToday = Math.max(0, cap - introducedToday);
  return {
    dailyNewCap: cap,
    introducedToday,
    remainingNewToday,
    capped: remainingNewToday === 0,
  };
}

/**
 * Intermittent lesson-plan queue selector on top of FSRS-5:
 *   1. Due learning / relearning (earliest dueAt)
 *   2. Drifted cards (underlying ADR / SKILL.md / golden path changed)
 *   3. Due review cards (most overdue first)
 *   4. Unseen new cards, ONLY while `introducedToday < dailyNewCap`, ordered by
 *      `LESSON_STAGE_ORDER` (`principle -> adr -> golden-path -> skill`).
 * Suspended cards are never selected.
 */
export function selectNextLessonCard(
  cards: readonly StudyCard[],
  progressMap: ReadonlyMap<string, CardProgress>,
  nowMs: number,
  opts: LessonSelectOptions = {},
): { next: StudyCardWithProgress | null; pacing: LessonPacing } {
  const dailyNewCap = opts.dailyNewCap ?? DEFAULT_DAILY_NEW_CAP;
  const pacing = computeLessonPacing(cards, progressMap, nowMs, dailyNewCap);

  const hydrated: StudyCardWithProgress[] = cards.map((card) => {
    const progress = progressMap.get(card.id) ?? createInitialProgress(card.id, card.factHash);
    const drifted = isCardDrifted(card, progress);
    const due = isCardDue(card, progress, nowMs);
    return { card, progress, due, drifted };
  });

  const active = hydrated.filter((item) => !item.progress.suspended);

  const dueLearning = active
    .filter((i) => i.due && (i.progress.state === "learning" || i.progress.state === "relearning"))
    .sort((a, b) => a.progress.dueAt - b.progress.dueAt);
  if (dueLearning.length > 0) return { next: dueLearning[0]!, pacing };

  const drifted = active.filter((i) => i.drifted);
  if (drifted.length > 0) return { next: drifted[0]!, pacing };

  const dueReview = active
    .filter((i) => i.due && i.progress.state === "review")
    .sort((a, b) => a.progress.dueAt - b.progress.dueAt);
  if (dueReview.length > 0) return { next: dueReview[0]!, pacing };

  if (pacing.remainingNewToday <= 0) {
    return { next: null, pacing };
  }

  const stageRank = (cardId: string): number => {
    const kind = opts.stageByCardId?.get(cardId);
    const idx = kind ? LESSON_STAGE_ORDER.indexOf(kind) : -1;
    return idx === -1 ? LESSON_STAGE_ORDER.length : idx;
  };

  const unseen = active
    .filter((i) => i.progress.state === "new")
    .sort((a, b) => stageRank(a.card.id) - stageRank(b.card.id));

  return { next: unseen[0] ?? null, pacing };
}
