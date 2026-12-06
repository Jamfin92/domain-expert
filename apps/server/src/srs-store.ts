import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { CardProgress } from "@psq/srs";
import { z } from "zod";
import { isStoreId, writeAtomicJson } from "./store.js";

/**
 * Per-deck persistent FSRS review progress store (`${stateDir}/${subdir}/<id>.json`).
 *
 * Uses `writeAtomicJson` and `isStoreId` from `store.ts` (ADR-001: one canonical
 * atomic JSON store owner). Repo decks default to `subdir: "srs"`; skill/lesson
 * packs use `subdir: "skill-srs"` so identical directory hashes never collide.
 */

const SRS_STORE_VERSION = 1;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const StoredCardProgress = z.object({
  cardId: z.string().min(1),
  state: z.enum(["new", "learning", "review", "relearning"]),
  dueAt: z.number().finite().nonnegative(),
  stability: z.number().finite().nonnegative(),
  difficulty: z.number().finite().min(0).max(10),
  reps: z.number().int().nonnegative(),
  lapses: z.number().int().nonnegative(),
  lastReviewAt: z.number().finite().nonnegative().nullable(),
  introducedAt: z.number().finite().nonnegative().optional(),
  factHash: z.string(),
  suspended: z.boolean(),
});

const StoredSrsDeck = z.object({
  version: z.literal(SRS_STORE_VERSION),
  repoId: z.string(),
  updatedAt: z.string(),
  cards: z.record(z.string(), StoredCardProgress),
});

export interface SrsWriteTraceEvent {
  subdir: string;
  deckId: string;
  cardId: string;
  state: CardProgress["state"];
  reps: number;
  lapses: number;
  suspended: boolean;
  factHash: string;
  persisted: boolean;
}

export class SrsStore {
  private readonly cache = new Map<string, Map<string, CardProgress>>();
  private readonly stateDir?: string;
  private readonly subdir: string;
  private readonly log: (line: unknown) => void;
  private readonly onWrite?: (event: SrsWriteTraceEvent) => void;

  constructor(options: {
    stateDir?: string;
    subdir?: string;
    log?: (line: unknown) => void;
    onWrite?: (event: SrsWriteTraceEvent) => void;
  } = {}) {
    this.stateDir = options.stateDir;
    this.subdir = options.subdir ?? "srs";
    this.log = options.log ?? ((line) => console.error(line));
    this.onWrite = options.onWrite;
  }

  private filePath(deckId: string): string | null {
    if (!this.stateDir) return null;
    if (!isStoreId(deckId)) throw new Error(`Not a repo id: ${JSON.stringify(deckId)}`);
    return join(this.stateDir, this.subdir, `${deckId}.json`);
  }

  getMap(deckId: string): Map<string, CardProgress> {
    const hit = this.cache.get(deckId);
    if (hit) return hit;

    const map = new Map<string, CardProgress>();
    const path = this.filePath(deckId);
    if (path) {
      try {
        const raw = readFileSync(path, "utf8");
        const parsed = StoredSrsDeck.safeParse(JSON.parse(raw));
        if (parsed.success) {
          for (const [id, entry] of Object.entries(parsed.data.cards)) {
            if (!FORBIDDEN_KEYS.has(id)) {
              map.set(id, entry);
            }
          }
        } else {
          this.log({ srsStore: "schema-invalid", deckId, issues: parsed.error.issues.length });
        }
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") {
          this.log({ srsStore: "read-failed", repoId: deckId, error: String(err) });
        }
      }
    }
    this.cache.set(deckId, map);
    return map;
  }

  put(deckId: string, progress: CardProgress): boolean {
    if (FORBIDDEN_KEYS.has(progress.cardId)) {
      throw new Error(`Invalid card id: ${JSON.stringify(progress.cardId)}`);
    }
    const map = this.getMap(deckId);
    const previous = map.get(progress.cardId);
    map.set(progress.cardId, progress);
    const persisted = this.persist(deckId, map);
    if (!persisted && this.stateDir) {
      // Preserve memory/disk coherence invariant on disk write failure.
      if (previous) map.set(progress.cardId, previous);
      else map.delete(progress.cardId);
    }
    this.onWrite?.({
      subdir: this.subdir,
      deckId,
      cardId: progress.cardId,
      state: progress.state,
      reps: progress.reps,
      lapses: progress.lapses,
      suspended: progress.suspended,
      factHash: progress.factHash,
      persisted,
    });
    return persisted;
  }

  private persist(deckId: string, map: Map<string, CardProgress>): boolean {
    const dest = this.filePath(deckId);
    if (!dest) return true;
    try {
      const cards: Record<string, CardProgress> = Object.create(null) as Record<string, CardProgress>;
      for (const [k, v] of map.entries()) {
        if (!FORBIDDEN_KEYS.has(k)) cards[k] = v;
      }
      const payload = {
        version: SRS_STORE_VERSION,
        repoId: deckId,
        updatedAt: new Date().toISOString(),
        cards,
      };
      writeAtomicJson(dest, payload);
      return true;
    } catch (err) {
      this.log({ srsStore: "write-failed", repoId: deckId, error: String(err) });
      return false;
    }
  }
}
