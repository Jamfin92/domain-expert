import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { InterpretPersistence, RepoGuideCache } from "@psq/interpret";
import { isStoreId, tempPathFor } from "./store.js";

/**
 * Atomic per-repo persistence for `@psq/interpret` (`${stateDir}/interpret/<repoId>.json`).
 *
 * Mirrors `store.ts` & `srs-store.ts`: `0o600` temp+rename inside destination
 * directory, `isStoreId`-gated, no-op when `stateDir` is undefined.
 */
export class InterpretStore implements InterpretPersistence {
  private readonly stateDir?: string;
  private readonly log: (line: unknown) => void;

  constructor(options: { stateDir?: string; log?: (line: unknown) => void } = {}) {
    this.stateDir = options.stateDir;
    this.log = options.log ?? ((line) => console.error(line));
  }

  private filePath(repoId: string): string | null {
    if (!this.stateDir) return null;
    if (!isStoreId(repoId)) throw new Error(`Not a repo id: ${JSON.stringify(repoId)}`);
    return join(this.stateDir, "interpret", `${repoId}.json`);
  }

  load(repoId: string): RepoGuideCache | null {
    const path = this.filePath(repoId);
    if (!path) return null;
    try {
      const raw = readFileSync(path, "utf8");
      const parsed = JSON.parse(raw) as Partial<RepoGuideCache>;
      if (parsed && parsed.version === 1 && parsed.repoId === repoId && parsed.brief && parsed.entities) {
        return parsed as RepoGuideCache;
      }
      return null;
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") {
        this.log({ interpretStore: "read-failed", repoId, error: String(err) });
      }
      return null;
    }
  }

  save(repoId: string, cache: RepoGuideCache): void {
    const dest = this.filePath(repoId);
    if (!dest) return;
    let tmp: string | null = null;
    try {
      mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
      tmp = tempPathFor(dest);
      writeFileSync(tmp, JSON.stringify(cache, null, 2), { encoding: "utf8", mode: 0o600 });
      renameSync(tmp, dest);
      tmp = null;
    } catch (err) {
      if (tmp) {
        try {
          unlinkSync(tmp);
        } catch {
          // ignore
        }
      }
      this.log({ interpretStore: "write-failed", repoId, error: String(err) });
    }
  }
}
