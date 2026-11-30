import { createHash } from "node:crypto";
import type { EntityGraph, Question, QuestionKind, Section } from "@psq/schema";
import { createInitialProgress, type CardProgress, type CardState } from "./fsrs.js";

/**
 * Deterministic projection from `@psq/quiz`'s `Question[]` + `EntityGraph` into
 * Anki-ready study cards with drift detection and priority queue ordering.
 */

export interface StudyCard {
  id: string;
  section: Section;
  kind: QuestionKind;
  gradeMode: Question["gradeMode"];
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

export interface StudyCardWithProgress {
  card: StudyCard;
  progress: CardProgress;
  due: boolean;
  drifted: boolean;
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
  bySection: Record<string, { total: number; due: number; newCount: number }>;
  subjects: string[];
}

export interface DeckFilter {
  section?: Section;
  subject?: string;
  state?: CardState | "due" | "drifted" | "suspended";
  q?: string;
}

export function canonicalAnswerOf(q: Question): string {
  if (q.gradeMode === "choice" && q.choices && q.answerIndex !== undefined) {
    return q.choices[q.answerIndex] ?? "";
  }
  if (q.gradeMode === "exec" && q.referenceSql) {
    return q.referenceSql;
  }
  if (q.answers && q.answers.length > 0) {
    return q.answers.join(" · ");
  }
  return "";
}

export function factHashOf(q: Question, canonicalAnswer: string): string {
  return createHash("sha256")
    .update(JSON.stringify([q.prompt, canonicalAnswer, q.rationale]))
    .digest("hex")
    .slice(0, 16);
}

function citationFor(graph: EntityGraph, subjects: string[]): string | null {
  for (const subj of subjects) {
    const entity = graph.entities.find((e) => e.name === subj);
    if (entity) return entity.file;
    const shape = graph.shapes.find((s) => s.name === subj);
    if (shape) return shape.file;
    const comp = graph.components.find((c) => c.name === subj || c.key === subj);
    if (comp) return comp.file;
  }
  return null;
}

export function projectStudyCards(graph: EntityGraph, questions: readonly Question[]): StudyCard[] {
  return questions.map((q) => {
    const canonicalAnswer = canonicalAnswerOf(q);
    return {
      id: q.id,
      section: q.section,
      kind: q.kind,
      gradeMode: q.gradeMode,
      generator: q.generator,
      prompt: q.prompt,
      choices: q.choices,
      sqlTemplate: q.sqlTemplate,
      templated: q.gradeMode === "exec" ? Boolean(q.sqlTemplate) : undefined,
      canonicalAnswer,
      rationale: q.rationale,
      subjects: q.subjects,
      citation: citationFor(graph, q.subjects),
      factHash: factHashOf(q, canonicalAnswer),
    };
  });
}

export function isCardDrifted(card: StudyCard, progress: CardProgress): boolean {
  return progress.reps > 0 && progress.factHash !== "" && progress.factHash !== card.factHash;
}

export function isCardDue(card: StudyCard, progress: CardProgress, nowMs: number): boolean {
  if (progress.suspended) return false;
  if (isCardDrifted(card, progress)) return true;
  if (progress.state === "new") return false;
  return progress.dueAt <= nowMs;
}

export function hydrateDeck(
  cards: readonly StudyCard[],
  progressById: ReadonlyMap<string, CardProgress>,
  nowMs: number,
): StudyCardWithProgress[] {
  return cards.map((card) => {
    const progress = progressById.get(card.id) ?? createInitialProgress(card.id, card.factHash);
    const drifted = isCardDrifted(card, progress);
    const due = isCardDue(card, progress, nowMs);
    return { card, progress, due, drifted };
  });
}

export function summarizeDeck(
  cards: readonly StudyCard[],
  progressById: ReadonlyMap<string, CardProgress>,
  nowMs: number,
): DeckSummary {
  const hydrated = hydrateDeck(cards, progressById, nowMs);
  let due = 0;
  let newCount = 0;
  let learning = 0;
  let review = 0;
  let drifted = 0;
  let suspended = 0;
  let mastered = 0;
  const bySection: DeckSummary["bySection"] = {};
  const subjectSet = new Set<string>();

  for (const item of hydrated) {
    const sec = (bySection[item.card.section] ??= { total: 0, due: 0, newCount: 0 });
    sec.total += 1;
    for (const s of item.card.subjects) subjectSet.add(s);

    if (item.progress.suspended) {
      suspended += 1;
      continue;
    }
    if (item.drifted) drifted += 1;
    if (item.due) {
      due += 1;
      sec.due += 1;
    }
    if (item.progress.state === "new") {
      newCount += 1;
      sec.newCount += 1;
    } else if (item.progress.state === "learning" || item.progress.state === "relearning") {
      learning += 1;
    } else {
      review += 1;
      if (item.progress.stability >= 21 && !item.drifted) mastered += 1;
    }
  }

  return {
    total: hydrated.length,
    due,
    newCount,
    learning,
    review,
    drifted,
    suspended,
    mastered,
    bySection,
    subjects: [...subjectSet].sort(),
  };
}

export function filterDeckCards(
  hydrated: readonly StudyCardWithProgress[],
  filter: DeckFilter = {},
): StudyCardWithProgress[] {
  const needle = filter.q?.trim().toLowerCase() ?? "";
  return hydrated.filter((item) => {
    if (filter.section && item.card.section !== filter.section) return false;
    if (filter.subject && !item.card.subjects.includes(filter.subject)) return false;
    if (filter.state) {
      if (filter.state === "suspended") {
        if (!item.progress.suspended) return false;
      } else if (filter.state === "drifted") {
        if (!item.drifted || item.progress.suspended) return false;
      } else if (filter.state === "due") {
        if (!item.due) return false;
      } else {
        if (item.progress.suspended || item.progress.state !== filter.state) return false;
      }
    }
    if (needle !== "") {
      const hay = [
        item.card.id,
        item.card.prompt,
        item.card.canonicalAnswer,
        item.card.rationale,
        ...item.card.subjects,
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });
}

/**
 * Selects the next study card:
 *   1. Due learning / relearning cards (earliest due first)
 *   2. Drifted cards (fact changed in repo since last review)
 *   3. Due review cards (most overdue first)
 *   4. Unseen new cards (stable bank order)
 */
export function selectNextCard(
  cards: readonly StudyCard[],
  progressById: ReadonlyMap<string, CardProgress>,
  filter: Omit<DeckFilter, "state"> = {},
  nowMs: number = Date.now(),
): StudyCardWithProgress | null {
  const pool = filterDeckCards(hydrateDeck(cards, progressById, nowMs), filter).filter(
    (i) => !i.progress.suspended,
  );

  const dueLearning = pool
    .filter((i) => i.due && (i.progress.state === "learning" || i.progress.state === "relearning"))
    .sort((a, b) => a.progress.dueAt - b.progress.dueAt);
  if (dueLearning[0]) return dueLearning[0];

  const drifted = pool.filter((i) => i.drifted);
  if (drifted[0]) return drifted[0];

  const dueReview = pool
    .filter((i) => i.due && i.progress.state === "review")
    .sort((a, b) => a.progress.dueAt - b.progress.dueAt);
  if (dueReview[0]) return dueReview[0];

  const unseen = pool.filter((i) => i.progress.state === "new");
  if (unseen[0]) return unseen[0];

  return null;
}
