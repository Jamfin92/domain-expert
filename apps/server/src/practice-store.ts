import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PracticeFramingCache, PracticePersistence } from "@psq/interpret";
import { isStoreId, writeAtomicJson } from "./store.js";

/**
 * Atomic persistence for `@psq/interpret` practice framings
 * (`${stateDir}/${subdir}/<id>.json`). Delegates staging/rename to
 * `writeAtomicJson` in `store.ts` (ADR-001).
 */
export class PracticeStore implements PracticePersistence {
  private readonly stateDir?: string;
  private readonly subdir: string;
  private readonly log: (line: unknown) => void;

  constructor(options: {
    stateDir?: string;
    subdir?: string;
    log?: (line: unknown) => void;
  } = {}) {
    this.stateDir = options.stateDir;
    this.subdir = options.subdir ?? "practice";
    this.log = options.log ?? ((line) => console.error(line));
  }

  private filePath(targetId: string): string | null {
    if (!this.stateDir) return null;
    if (!isStoreId(targetId)) throw new Error(`Not a valid id: ${JSON.stringify(targetId)}`);
    return join(this.stateDir, this.subdir, `${targetId}.json`);
  }

  load(targetId: string): PracticeFramingCache | null {
    const path = this.filePath(targetId);
    if (!path) return null;
    try {
      const raw = readFileSync(path, "utf8");
      const parsed = JSON.parse(raw) as Partial<PracticeFramingCache>;
      if (
        parsed &&
        parsed.version === 1 &&
        parsed.targetId === targetId &&
        parsed.cards &&
        parsed.stats &&
        typeof parsed.stats === "object"
      ) {
        return parsed as PracticeFramingCache;
      }
      return null;
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") {
        this.log({ practiceStore: "read-failed", targetId, error: String(err) });
      }
      return null;
    }
  }

  save(targetId: string, cache: PracticeFramingCache): void {
    const dest = this.filePath(targetId);
    if (!dest) return;
    try {
      writeAtomicJson(dest, cache);
    } catch (err) {
      this.log({ practiceStore: "write-failed", targetId, error: String(err) });
    }
  }
}
