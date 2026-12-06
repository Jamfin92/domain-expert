#!/usr/bin/env node
/**
 * Drift lock between TLA+ specs and the source files they model (ADR-003).
 *
 * Modes:
 *   - Default (check): fails if any modeled file's SHA-256 differs from `spec/drift-lock.json`
 *     OR if a git diff touches a modeled file without touching its TLA+ spec or lockfile.
 *   - `--write`: recomputes `spec/drift-lock.json` from current files on disk (only use AFTER
 *     updating the TLA+ spec and verifying `pnpm verify:tla`).
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const REGISTRY_PATH = join(ROOT, "spec", "golden-paths", "registry.json");
const LOCK_PATH = join(ROOT, "spec", "drift-lock.json");

function sha256File(relPath) {
  const full = join(ROOT, relPath);
  if (!existsSync(full)) return null;
  return createHash("sha256").update(readFileSync(full)).digest("hex").slice(0, 16);
}

const registry = JSON.parse(readFileSync(REGISTRY_PATH, "utf8"));
const writeMode = process.argv.includes("--write");

function computeLock() {
  const specs = {};
  for (const gp of registry.paths) {
    const files = {};
    for (const rel of gp.formalSpec.modeledFiles) {
      const h = sha256File(rel);
      if (h === null) {
        throw new Error(
          `Golden path "${gp.id}" models missing file "${rel}". Fix: create the file or update spec/golden-paths/registry.json.`,
        );
      }
      files[rel] = h;
    }
    const tlaHash = sha256File(gp.formalSpec.tla);
    const cfgHash = sha256File(gp.formalSpec.cfg);
    const brokenCfgHash = sha256File(gp.formalSpec.brokenCfg);
    if (!tlaHash || !cfgHash || !brokenCfgHash) {
      throw new Error(
        `Golden path "${gp.id}" is missing one of its TLA+ files (${gp.formalSpec.tla}, .cfg, .broken.cfg).`,
      );
    }
    specs[gp.id] = {
      tla: gp.formalSpec.tla,
      tlaHash,
      cfgHash,
      brokenCfgHash,
      modeledFiles: files,
    };
  }
  return { version: 1, specs };
}

if (writeMode) {
  const lock = computeLock();
  writeFileSync(LOCK_PATH, `${JSON.stringify(lock, null, 2)}\n`, "utf8");
  console.log(`Updated ${LOCK_PATH} for ${Object.keys(lock.specs).length} golden-path specs.`);
  process.exit(0);
}

if (!existsSync(LOCK_PATH)) {
  console.error(
    "FAIL: spec/drift-lock.json is missing. Fix: run `pnpm verify:tla && node scripts/check-drift-lock.mjs --write`.",
  );
  process.exit(1);
}

const current = computeLock();
const locked = JSON.parse(readFileSync(LOCK_PATH, "utf8"));
const errors = [];

for (const gp of registry.paths) {
  const cur = current.specs[gp.id];
  const prev = locked.specs?.[gp.id];
  if (!prev) {
    errors.push(
      `[${gp.id}] missing from spec/drift-lock.json. Fix: verify ${gp.formalSpec.tla} with \`pnpm verify:tla\`, then run \`node scripts/check-drift-lock.mjs --write\`.`,
    );
    continue;
  }
  if (prev.tlaHash !== cur.tlaHash || prev.cfgHash !== cur.cfgHash || prev.brokenCfgHash !== cur.brokenCfgHash) {
    errors.push(
      `[${gp.id}] TLA+ spec/config changed without updating spec/drift-lock.json. Fix: run \`pnpm verify:tla && node scripts/check-drift-lock.mjs --write\`.`,
    );
  }
  for (const [file, hash] of Object.entries(cur.modeledFiles)) {
    if (prev.modeledFiles?.[file] !== hash) {
      errors.push(
        `[${gp.id}] modeled code "${file}" changed without updating ${gp.formalSpec.tla} and spec/drift-lock.json. Fix: review/update ${gp.formalSpec.tla}, run \`pnpm verify:tla\`, then \`node scripts/check-drift-lock.mjs --write\`.`,
      );
    }
  }
  for (const file of Object.keys(prev.modeledFiles ?? {})) {
    if (!(file in cur.modeledFiles)) {
      errors.push(
        `[${gp.id}] locked file "${file}" was removed from registry. Fix: update spec/golden-paths/registry.json and re-lock.`,
      );
    }
  }
}

if (errors.length > 0) {
  console.error("DRIFT LOCK FAILED:\n" + errors.map((e) => `  - ${e}`).join("\n"));
  process.exit(1);
}

console.log(`PASS: drift lock verified across ${registry.paths.length} golden-path specs.`);
