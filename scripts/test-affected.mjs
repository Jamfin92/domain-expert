#!/usr/bin/env node
/**
 * Path-routed test runner (ADR-003).
 *
 * Maps changed files (from `--files a,b` or git diff against `--base <ref>`)
 * to touched golden paths in `spec/golden-paths/registry.json`:
 *   - Core or protected guard file changed -> runs FULL unit suite + ALL TLA+ specs.
 *   - Only specific golden path(s) changed -> runs ONLY tests & TLA+ specs for those paths.
 *   - Unrelated docs/non-golden files -> exits 0 fast with 0 heavy tests run.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const registry = JSON.parse(readFileSync(join(ROOT, "spec", "golden-paths", "registry.json"), "utf8"));

function argValue(flag) {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : null;
}

function getChangedFiles() {
  const explicit = argValue("--files");
  if (explicit !== null) {
    return explicit
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  const base = argValue("--base");
  try {
    const args = base ? ["diff", "--name-only", `${base}...HEAD`] : ["status", "--porcelain"];
    const raw = execFileSync("git", args, { cwd: ROOT, encoding: "utf8" });
    if (base) {
      return raw.split("\n").map((s) => s.trim()).filter(Boolean);
    }
    return raw
      .split("\n")
      .map((l) => l.slice(3).trim())
      .map((p) => (p.includes(" -> ") ? p.split(" -> ")[1] : p))
      .filter(Boolean);
  } catch {
    return [];
  }
}

const dryRun = process.argv.includes("--dry-run");
const changed = getChangedFiles();

const coreSet = new Set([...(registry.coreFiles ?? []), ...(registry.protectedGuardPaths ?? [])]);
const touchedCore = changed.filter((f) => coreSet.has(f));

const touchedPaths = new Set();
for (const f of changed) {
  for (const gp of registry.paths) {
    const related = new Set([
      ...(gp.ownerFiles ?? []),
      ...(gp.formalSpec?.modeledFiles ?? []),
      gp.formalSpec?.tla,
      gp.formalSpec?.cfg,
      gp.formalSpec?.brokenCfg,
      ...(gp.tests?.unit ?? []),
    ]);
    if (related.has(f)) {
      touchedPaths.add(gp.id);
    }
  }
}

if (touchedCore.length > 0) {
  console.log(`Core/guard files changed (${touchedCore.join(", ")}) -> escalating to FULL run.`);
  if (dryRun) {
    console.log("DRY RUN: full suite + all TLA+ specs");
    process.exit(0);
  }
  execFileSync(process.execPath, [join(ROOT, "scripts", "verify-tla.mjs")], {
    cwd: ROOT,
    stdio: "inherit",
  });
  execFileSync("pnpm", ["test"], {
    cwd: ROOT,
    stdio: "inherit",
    env: { ...process.env, PSQ_NO_CORPUS: "1" },
  });
  process.exit(0);
}

if (touchedPaths.size === 0) {
  console.log(
    changed.length === 0
      ? "No changed files detected -> fast pass."
      : `Changed files (${changed.join(", ")}) touch no golden paths or core files -> fast pass.`,
  );
  process.exit(0);
}

const pathIds = [...touchedPaths].sort();
const testFiles = new Set();
for (const id of pathIds) {
  const gp = registry.paths.find((p) => p.id === id);
  for (const tf of gp?.tests?.unit ?? []) testFiles.add(tf);
}

console.log(`Touched golden path(s): ${pathIds.join(", ")}`);
console.log(`Selected tests (${testFiles.size}): ${[...testFiles].join(", ")}`);

if (dryRun) {
  process.exit(0);
}

for (const id of pathIds) {
  execFileSync(process.execPath, [join(ROOT, "scripts", "verify-tla.mjs"), id], {
    cwd: ROOT,
    stdio: "inherit",
  });
}

execFileSync("pnpm", ["vitest", "run", ...testFiles], {
  cwd: ROOT,
  stdio: "inherit",
  env: { ...process.env, PSQ_NO_CORPUS: "1" },
});
