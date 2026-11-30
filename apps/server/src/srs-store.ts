import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { CardProgress } from "@psq/srs";
import { z } from "zod";
import { isStoreId, tempPathFor } from "./store.js";

/**
 * Per-repo persistent FSRS review progress store (`${stateDir}/srs/<repoId>.json`).
 *
 * Follows the exact atomic temp+rename + `0o600` + `isStoreId` discipline of
 * `store.ts`. When `stateDir` is undefined (unit tests / ephemeral runs),
 * operates purely in memory.
 */

const SRS_STORE_VERSION = 1;

const StoredCardProgress = z.object({
  cardId: z.string(),
  state: z.enum(["new", "learning", "review", "relearning"]),
  dueAt: z.number(),
  stability: z.number(),
  difficulty: z.number(),
  reps: z.number().int().nonnegative(),
  lapses: z.number().int().nonnegative(),
  lastReviewAt: z.number().nullable(),
  factHash: z.string(),
  suspended: z.boolean(),
});

const StoredSrsDeck = z.object({
  version: z.literal(SRS_STORE_VERSION),
  repoId: z.string(),
  updatedAt: z.string(),
  cards: z.record(z.string(), StoredCardProgress),
});

export class SrsStore {
  private readonly cache = new Map<string, Map<string, CardProgress>>();
  private readonly stateDir?: string;
  private readonly log: (line: unknown) => void;

  constructor(options: { stateDir?: string; log?: (line: unknown) => void } = {}) {
    this.stateDir = options.stateDir;
    this.log = options.log ?? ((line) => console.error(line));
  }

  private filePath(repoId: string): string | null {
    if (!this.stateDir) return null;
    if (!isStoreId(repoId)) throw new Error(`Not a repo id: ${JSON.stringify(repoId)}`);
    return join(this.stateDir, "srs", `${repoId}.json`);
  }

  getMap(repoId: string): Map<string, CardProgress> {
    const hit = this.cache.get(repoId);
    if (hit) return hit;

    const map = new Map<string, CardProgress>();
    const path = this.filePath(repoId);
    if (path) {
      try {
        const raw = readFileSync(path, "utf8");
        const parsed = StoredSrsDeck.safeParse(JSON.parse(raw));
        if (parsed.success) {
          for (const [id, entry] of Object.entries(parsed.data.cards)) {
            map.set(id, entry);
          }
        }
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") {
          this.log({ srsStore: "read-failed", repoId, error: String(err) });
        }
      }
    }
    this.cache.set(repoId, map);
    return map;
  }

  put(repoId: string, progress: CardProgress): void {
    const map = this.getMap(repoId);
    map.set(progress.cardId, progress);
    this.persist(repoId, map);
  }

  private persist(repoId: string, map: Map<string, CardProgress>): void {
    const dest = this.filePath(repoId);
    if (!dest) return;
    let tmp: string | null = null;
    try {
      mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
      const payload = {
        version: SRS_STORE_VERSION,
        repoId,
        updatedAt: new Date().toISOString(),
        cards: Object.fromEntries(map.entries()),
      };
      tmp = tempPathFor(dest);
      writeFileSync(tmp, JSON.stringify(payload, null, 2), { encoding: "utf8", mode: 0o600 });
      renameSync(tmp, dest);
      tmp = null;
    } catch (err) {
      if (tmp) {
        try {
          unlinkSync(tmp);
        } catch {
          // ignore cleanup failure
        }
      }
      this.log({ srsStore: "write-failed", repoId, error: String(err) });
    }
  }
}
