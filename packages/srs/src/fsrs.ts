/**
 * Pure FSRS-5 spaced-repetition scheduler (zero external deps, deterministic).
 *
 * Given `(progress, rating, nowMs)`, returns the exact next scheduling state
 * (`stability`, `difficulty`, `dueAt`, `state`, `reps`, `lapses`).
 */

export type Rating = 1 | 2 | 3 | 4; // 1=Again, 2=Hard, 3=Good, 4=Easy
export type CardState = "new" | "learning" | "review" | "relearning";

export interface CardProgress {
  cardId: string;
  state: CardState;
  /** Epoch ms when the card is next due. 0 for never-reviewed cards. */
  dueAt: number;
  /** Stability in days (time for retrievability to drop from 100% to 90%). */
  stability: number;
  /** Difficulty in [1, 10]. */
  difficulty: number;
  reps: number;
  lapses: number;
  lastReviewAt: number | null;
  /** Epoch ms when the card was first introduced (reps transitioned 0 -> 1). */
  introducedAt?: number;
  /** Hash of prompt+answer+rationale when last reviewed (for drift detection). */
  factHash: string;
  suspended: boolean;
}

export interface IntervalPreview {
  rating: Rating;
  label: "Again" | "Hard" | "Good" | "Easy";
  intervalMs: number;
  intervalText: string;
  nextState: CardState;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const MAX_INTERVAL_DAYS = 36_500;
const TARGET_RETENTION = 0.9;

/** Default FSRS-5 weights (19 parameters). */
const W = [
  0.40255, 1.18385, 3.173, 15.69105,
  7.1949, 0.5345, 1.4604, 0.0046,
  1.54575, 0.1192, 1.01925, 1.9395,
  0.11, 0.29605, 2.2698, 0.2315,
  2.9898, 0.51655, 0.6621,
] as const;

const DECAY = -0.5;
const FACTOR = Math.pow(0.9, 1 / DECAY) - 1; // 19/81 ≈ 0.2345679

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export function createInitialProgress(cardId: string, factHash: string): CardProgress {
  return {
    cardId,
    state: "new",
    dueAt: 0,
    stability: 0,
    difficulty: 0,
    reps: 0,
    lapses: 0,
    lastReviewAt: null,
    factHash,
    suspended: false,
  };
}

function initialStability(rating: Rating): number {
  return Math.max(0.1, W[rating - 1]!);
}

function initialDifficulty(rating: Rating): number {
  return clamp(W[4] - Math.exp(W[5] * (rating - 1)) + 1, 1, 10);
}

function retrievability(elapsedDays: number, stability: number): number {
  if (stability <= 0 || elapsedDays <= 0) return 1;
  return Math.pow(1 + (FACTOR * elapsedDays) / stability, DECAY);
}

function nextIntervalDays(stability: number): number {
  const raw = (stability / FACTOR) * (Math.pow(TARGET_RETENTION, 1 / DECAY) - 1);
  return clamp(Math.round(raw), 1, MAX_INTERVAL_DAYS);
}

function nextDifficulty(d: number, rating: Rating): number {
  const delta = -W[6] * (rating - 3);
  const damped = d + delta * ((10 - d) / 9);
  const d0Easy = initialDifficulty(4);
  const reverted = W[7] * d0Easy + (1 - W[7]) * damped;
  return clamp(reverted, 1, 10);
}

function nextRecallStability(d: number, s: number, r: number, rating: Rating): number {
  const hardPenalty = rating === 2 ? W[15] : 1;
  const easyBonus = rating === 4 ? W[16] : 1;
  const growth =
    Math.exp(W[8]) *
    (11 - d) *
    Math.pow(Math.max(0.1, s), -W[9]) *
    (Math.exp((1 - r) * W[10]) - 1) *
    hardPenalty *
    easyBonus;
  return Math.max(0.1, s * (1 + growth));
}

function nextForgetStability(d: number, s: number, r: number): number {
  const sNew =
    W[11] *
    Math.pow(d, -W[12]) *
    (Math.pow(Math.max(0.1, s) + 1, W[13]) - 1) *
    Math.exp((1 - r) * W[14]);
  return Math.max(0.1, Math.min(sNew, s));
}

function shortTermStability(s: number, rating: Rating): number {
  return Math.max(0.1, s * Math.exp(W[17] * (rating - 3 + W[18])));
}

/**
 * Pure FSRS-5 transition. Deterministic for identical inputs.
 */
export function scheduleReview(
  prev: CardProgress,
  rating: Rating,
  nowMs: number,
  factHash: string = prev.factHash,
): CardProgress {
  const reps = prev.reps + 1;
  const introducedAt = prev.reps === 0 ? nowMs : (prev.introducedAt ?? prev.lastReviewAt ?? nowMs);
  const base = {
    cardId: prev.cardId,
    reps,
    lastReviewAt: nowMs,
    introducedAt,
    factHash,
    suspended: prev.suspended,
  };

  if (prev.state === "new") {
    const s = initialStability(rating);
    const d = initialDifficulty(rating);
    if (rating === 1) {
      return { ...base, state: "learning", stability: s, difficulty: d, lapses: prev.lapses, dueAt: nowMs + 1 * MINUTE_MS };
    }
    if (rating === 2) {
      return { ...base, state: "learning", stability: s, difficulty: d, lapses: prev.lapses, dueAt: nowMs + 6 * MINUTE_MS };
    }
    if (rating === 3) {
      return { ...base, state: "learning", stability: s, difficulty: d, lapses: prev.lapses, dueAt: nowMs + 10 * MINUTE_MS };
    }
    const days = nextIntervalDays(s);
    return { ...base, state: "review", stability: s, difficulty: d, lapses: prev.lapses, dueAt: nowMs + days * DAY_MS };
  }

  if (prev.state === "learning" || prev.state === "relearning") {
    const s = shortTermStability(prev.stability || initialStability(rating), rating);
    const d = nextDifficulty(prev.difficulty || initialDifficulty(rating), rating);
    if (rating === 1) {
      return { ...base, state: prev.state, stability: s, difficulty: d, lapses: prev.lapses, dueAt: nowMs + 1 * MINUTE_MS };
    }
    if (rating === 2) {
      return { ...base, state: prev.state, stability: s, difficulty: d, lapses: prev.lapses, dueAt: nowMs + 10 * MINUTE_MS };
    }
    const goodDays = nextIntervalDays(s);
    const days = rating === 4 ? Math.max(goodDays + 1, nextIntervalDays(s * 1.4)) : goodDays;
    return { ...base, state: "review", stability: s, difficulty: d, lapses: prev.lapses, dueAt: nowMs + days * DAY_MS };
  }

  // Review state
  const elapsedDays = prev.lastReviewAt === null ? 0 : Math.max(0, (nowMs - prev.lastReviewAt) / DAY_MS);
  const r = retrievability(elapsedDays, prev.stability);
  const d = nextDifficulty(prev.difficulty, rating);

  if (rating === 1) {
    const s = nextForgetStability(d, prev.stability, r);
    return {
      ...base,
      state: "relearning",
      stability: s,
      difficulty: d,
      lapses: prev.lapses + 1,
      dueAt: nowMs + 5 * MINUTE_MS,
    };
  }

  const s = nextRecallStability(d, prev.stability, r, rating);
  const hardS = nextRecallStability(d, prev.stability, r, 2);
  const goodS = nextRecallStability(d, prev.stability, r, 3);
  let days = nextIntervalDays(s);
  if (rating === 3) days = Math.max(days, nextIntervalDays(hardS) + (prev.stability >= 1 ? 1 : 0));
  if (rating === 4) days = Math.max(days, nextIntervalDays(goodS) + 1);

  return {
    ...base,
    state: "review",
    stability: s,
    difficulty: d,
    lapses: prev.lapses,
    dueAt: nowMs + days * DAY_MS,
  };
}

export function formatInterval(ms: number): string {
  if (ms < HOUR_MS) {
    const mins = Math.max(1, Math.round(ms / MINUTE_MS));
    return `${mins}m`;
  }
  if (ms < DAY_MS) {
    const hrs = Math.max(1, Math.round(ms / HOUR_MS));
    return `${hrs}h`;
  }
  const days = Math.round(ms / DAY_MS);
  if (days < 30) return `${days}d`;
  if (days < 365) return `${(days / 30).toFixed(1).replace(/\.0$/, "")}mo`;
  return `${(days / 365).toFixed(1).replace(/\.0$/, "")}y`;
}

const LABELS: Record<Rating, IntervalPreview["label"]> = {
  1: "Again",
  2: "Hard",
  3: "Good",
  4: "Easy",
};

export function previewIntervals(prev: CardProgress, nowMs: number): IntervalPreview[] {
  return ([1, 2, 3, 4] as const).map((rating) => {
    const next = scheduleReview(prev, rating, nowMs);
    const intervalMs = Math.max(MINUTE_MS, next.dueAt - nowMs);
    return {
      rating,
      label: LABELS[rating],
      intervalMs,
      intervalText: formatInterval(intervalMs),
      nextState: next.state,
    };
  });
}

export function isRating(value: unknown): value is Rating {
  return value === 1 || value === 2 || value === 3 || value === 4;
}
