import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { extractSkillPack, summarizeSkillPack } from "@psq/extract";
import type { SkillInterpretPersistence, SkillPackGuideCache } from "@psq/interpret";
import type { SkillPack, SkillPackSummary } from "@psq/schema";
import { isStoreId, writeAtomicJson } from "./store.js";

/**
 * Resolve default local skill pack roots without mutating anything on disk.
 *
 * - When `PSQ_SKILL_PACKS` is set, splits on `,` or `:` (empty string disables
 *   auto-discovery cleanly).
 * - Otherwise checks `~/.gemini/config/plugins/pstack` when `HOME` is set.
 */
function isExistingDir(p: string): boolean {
  try {
    return existsSync(p) && statSync(p).isDirectory();
  } catch {
    return false;
  }
}

export function defaultSkillPackRoots(env: NodeJS.ProcessEnv = process.env): string[] {
  const configured = env["PSQ_SKILL_PACKS"];
  if (configured !== undefined) {
    return configured
      .split(/[,:]/)
      .map((s) => s.trim())
      .filter((p) => p !== "" && isExistingDir(p));
  }
  const candidates: string[] = [];
  const cwd = process.cwd();
  if (isExistingDir(join(cwd, "docs", "adr")) || isExistingDir(join(cwd, "skills"))) {
    candidates.push(cwd);
  }
  const home = env["HOME"];
  if (home) {
    candidates.push(join(home, ".gemini", "config", "plugins", "pstack"));
  }
  return [...new Set(candidates.map((p) => resolve(p)))].filter((p) => isExistingDir(p));
}

/**
 * In-memory registry of extracted Markdown skill packs (`SKILL.md` collections).
 *
 * Lazy-seeds configured default roots on first `list()` so `createApp()` does
 * zero disk I/O at construction time (matching `Workspace`'s boot contract).
 */
export class SkillPackStore {
  private readonly packs = new Map<string, SkillPack>();
  private readonly initialRoots: readonly string[] | undefined;
  private seeded = false;
  private readonly log: (line: unknown) => void;

  constructor(options: {
    initialRoots?: readonly string[];
    log?: (line: unknown) => void;
  } = {}) {
    this.initialRoots = options.initialRoots;
    this.log = options.log ?? ((line) => console.error(line));
  }

  private ensureSeeded(): void {
    if (this.seeded) return;
    this.seeded = true;
    const roots = this.initialRoots ?? defaultSkillPackRoots();
    for (const root of roots) {
      try {
        const pack = extractSkillPack(root);
        if (pack.skills.length > 0) {
          this.packs.set(pack.id, pack);
        }
      } catch (err) {
        this.log({ skillPackStore: "seed-failed", root, error: String(err) });
      }
    }
  }

  open(rootPath: string): SkillPack {
    this.ensureSeeded();
    const resolved = resolve(rootPath);
    const pack = extractSkillPack(resolved);
    if (pack.skills.length === 0) {
      throw new Error(`No SKILL.md files found under ${resolved}.`);
    }
    this.packs.set(pack.id, pack);
    return pack;
  }

  list(): SkillPackSummary[] {
    this.ensureSeeded();
    return [...this.packs.values()]
      .map((p) => summarizeSkillPack(p))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  get(id: string): SkillPack | undefined {
    this.ensureSeeded();
    return this.packs.get(id);
  }

  refresh(id: string): SkillPack | undefined {
    this.ensureSeeded();
    const existing = this.packs.get(id);
    if (!existing) return undefined;
    const updated = extractSkillPack(existing.root);
    this.packs.set(id, updated);
    return updated;
  }

  close(id: string): boolean {
    this.ensureSeeded();
    return this.packs.delete(id);
  }
}

/**
 * Atomic per-pack persistence for `@psq/interpret` skill commentary
 * (`${stateDir}/skill-interpret/<packId>.json`).
 */
export class SkillInterpretStore implements SkillInterpretPersistence {
  private readonly stateDir?: string;
  private readonly log: (line: unknown) => void;

  constructor(options: { stateDir?: string; log?: (line: unknown) => void } = {}) {
    this.stateDir = options.stateDir;
    this.log = options.log ?? ((line) => console.error(line));
  }

  private filePath(packId: string): string | null {
    if (!this.stateDir) return null;
    if (!isStoreId(packId)) throw new Error(`Not a pack id: ${JSON.stringify(packId)}`);
    return join(this.stateDir, "skill-interpret", `${packId}.json`);
  }

  load(packId: string): SkillPackGuideCache | null {
    const path = this.filePath(packId);
    if (!path) return null;
    try {
      const raw = readFileSync(path, "utf8");
      const parsed = JSON.parse(raw) as Partial<SkillPackGuideCache>;
      if (
        parsed &&
        parsed.version === 1 &&
        parsed.packId === packId &&
        parsed.cards &&
        parsed.stats &&
        typeof parsed.stats === "object"
      ) {
        return parsed as SkillPackGuideCache;
      }
      return null;
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") {
        this.log({ skillInterpretStore: "read-failed", packId, error: String(err) });
      }
      return null;
    }
  }

  save(packId: string, cache: SkillPackGuideCache): void {
    const dest = this.filePath(packId);
    if (!dest) return;
    try {
      writeAtomicJson(dest, cache);
    } catch (err) {
      this.log({ skillInterpretStore: "write-failed", packId, error: String(err) });
    }
  }
}
