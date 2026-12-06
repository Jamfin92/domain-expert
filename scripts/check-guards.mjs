#!/usr/bin/env node
/**
 * Unbypassable ADR & golden-path guard checker (ADR-001..004).
 *
 * Every failure names the exact file, rule, and fix command.
 * Zero suppression comments or bypass env flags are honored.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const REGISTRY_PATH = join(ROOT, "spec", "golden-paths", "registry.json");

const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "coverage",
  "test/fixtures",
]);

function walkFiles(dirRel, predicate) {
  const out = [];
  const start = join(ROOT, dirRel);
  if (!existsSync(start)) return out;
  const walk = (abs) => {
    const rel = relative(ROOT, abs).replace(/\\/g, "/");
    if (SKIP_DIRS.has(rel)) return;
    for (const entry of readdirSync(abs, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === ".git" || entry.name === "dist") continue;
      const next = join(abs, entry.name);
      if (entry.isDirectory()) walk(next);
      else if (entry.isFile()) {
        const nextRel = relative(ROOT, next).replace(/\\/g, "/");
        if (predicate(nextRel)) out.push(nextRel);
      }
    }
  };
  walk(start);
  return out.sort();
}

const failures = [];
function fail(rule, file, line, message, fix) {
  const loc = line ? `${file}:${line}` : file;
  failures.push(`[${rule}] ${loc} — ${message}\n    Fix: ${fix}`);
}

const codeFiles = [
  ...walkFiles("packages", (f) => /\.(ts|tsx|mjs|js)$/.test(f)),
  ...walkFiles("apps", (f) => /\.(ts|tsx|mjs|js)$/.test(f)),
  ...walkFiles("e2e", (f) => /\.(ts|tsx|mjs|js)$/.test(f)),
  ...walkFiles("test", (f) => /\.(ts|tsx|mjs|js)$/.test(f) && !f.startsWith("test/fixtures/")),
  ...walkFiles("scripts", (f) => /\.(ts|tsx|mjs|js)$/.test(f)),
];

const sourceFiles = codeFiles.filter(
  (f) => !f.includes("/test/") && !f.startsWith("test/") && !f.endsWith(".test.ts") && !f.endsWith(".e2e.ts"),
);
const testFiles = codeFiles.filter((f) => f.endsWith(".test.ts") || f.endsWith(".e2e.ts"));

// Build token strings dynamically so this checker does not false-positive on its own patterns.
const SUPPRESSION_PATTERNS = [
  { label: "@ts-ignore", re: new RegExp("@ts-" + "ignore\\b") },
  { label: "@ts-expect-error", re: new RegExp("@ts-" + "expect-error\\b") },
  { label: "@ts-nocheck", re: new RegExp("@ts-" + "nocheck\\b") },
  { label: "eslint-disable", re: new RegExp("eslint-" + "disable\\b") },
  { label: "oxlint-disable", re: new RegExp("oxlint-" + "disable\\b") },
  { label: "psq-guard-disable", re: new RegExp("psq-guard-" + "disable\\b") },
];

const SKIP_TEST_PATTERNS = [
  { label: "unconditional .skip(", re: new RegExp("\\b(?:describe|it|test)\\." + "skip\\s*\\(") },
  { label: "focused .only(", re: new RegExp("\\b(?:describe|it|test)\\." + "only\\s*\\(") },
];

const BYPASS_PATTERNS = [
  { label: "--no-verify", re: new RegExp("--no-" + "verify\\b") },
  { label: "PSQ_SKIP_GUARDS", re: new RegExp("PSQ_SKIP_" + "GUARDS\\b") },
  { label: "SKIP_CI", re: new RegExp("\\bSKIP_" + "CI\\b") },
];

// 1. ADR-004: Zero suppression comments in packages/, apps/, scripts/, e2e/
for (const file of codeFiles) {
  if (file === "scripts/check-guards.mjs") continue;
  const lines = readFileSync(join(ROOT, file), "utf8").split("\n");
  lines.forEach((text, idx) => {
    for (const pat of SUPPRESSION_PATTERNS) {
      if (pat.re.test(text)) {
        fail(
          "ADR-004",
          file,
          idx + 1,
          `Forbidden suppression directive "${pat.label}".`,
          "Fix the underlying type or lint issue instead of suppressing it.",
        );
      }
    }
  });
}

// 2. ADR-004: Zero unconditionally skipped or focused tests
for (const file of testFiles) {
  const lines = readFileSync(join(ROOT, file), "utf8").split("\n");
  lines.forEach((text, idx) => {
    for (const pat of SKIP_TEST_PATTERNS) {
      if (pat.re.test(text)) {
        fail(
          "ADR-004",
          file,
          idx + 1,
          `Forbidden ${pat.label} in test suite.`,
          "Remove .skip/.only and make the test pass (use skipIf only for external corpus/browser).",
        );
      }
    }
  });
}

// 3. ADR-004: Zero bypass flags in package.json, scripts/, or .github/
const configFiles = [
  "package.json",
  ...walkFiles("scripts", () => true),
  ...walkFiles(".github", () => true),
].filter((f) => existsSync(join(ROOT, f)) && f !== "scripts/check-guards.mjs");

for (const file of configFiles) {
  const lines = readFileSync(join(ROOT, file), "utf8").split("\n");
  lines.forEach((text, idx) => {
    for (const pat of BYPASS_PATTERNS) {
      if (pat.re.test(text)) {
        fail(
          "ADR-004",
          file,
          idx + 1,
          `Forbidden bypass flag "${pat.label}".`,
          "Remove the bypass flag; all guards must run unconditionally.",
        );
      }
    }
  });
}

// 4. ADR-001: One canonical owner rules
for (const file of sourceFiles) {
  const lines = readFileSync(join(ROOT, file), "utf8").split("\n");
  lines.forEach((text, idx) => {
    // 4a. No direct runtime import/require of "node:sqlite" outside driver.ts
    if (
      file !== "packages/extract/src/sqlite/driver.ts" &&
      /\b(?:import\s+(?!type\b).*["']node:sqlite["']|require\s*\(\s*["']node:sqlite["']\s*\))/.test(text)
    ) {
      fail(
        "ADR-001",
        file,
        idx + 1,
        'Direct runtime "node:sqlite" import outside single driver owner.',
        'Import DatabaseSync from "@psq/extract" (packages/extract/src/sqlite/driver.ts).',
      );
    }

    // 4b. No Math.random() inside packages/ (determinism law)
    if (file.startsWith("packages/") && /\bMath\.random\s*\(/.test(text)) {
      fail(
        "ADR-001",
        file,
        idx + 1,
        "Non-deterministic Math.random() call inside packages/.",
        'Use seeded `rng()` from "@psq/quiz".',
      );
    }

    // 4c. No duplicate extractJsonObject definitions outside packages/interpret/src/shared.ts
    if (
      file !== "packages/interpret/src/shared.ts" &&
      /\bfunction\s+extractJsonObject\b/.test(text)
    ) {
      fail(
        "ADR-001",
        file,
        idx + 1,
        "Duplicate extractJsonObject implementation.",
        'Import `extractJsonObject` from "packages/interpret/src/shared.ts".',
      );
    }

    // 4d. No raw renameSync atomic JSON persistence outside apps/server/src/store.ts
    if (
      file.startsWith("apps/server/src/") &&
      file !== "apps/server/src/store.ts" &&
      /\brenameSync\s*\(/.test(text)
    ) {
      fail(
        "ADR-001",
        file,
        idx + 1,
        "Direct renameSync() outside canonical atomic JSON store.",
        'Use `writeAtomicJson()` from "apps/server/src/store.ts".',
      );
    }

    // 4e. ADR-002: @psq/quiz must NEVER import @psq/interpret (no model grading)
    if (file.startsWith("packages/quiz/") && /["']@psq\/interpret["']/.test(text)) {
      fail(
        "ADR-002",
        file,
        idx + 1,
        "Forbidden import of @psq/interpret inside @psq/quiz.",
        "Keep @psq/quiz strictly deterministic with zero LLM/interpret dependency.",
      );
    }
  });
}

// 5. ADR-003: Golden path registry integrity check
if (!existsSync(REGISTRY_PATH)) {
  fail(
    "ADR-003",
    "spec/golden-paths/registry.json",
    null,
    "Golden path registry is missing.",
    "Create spec/golden-paths/registry.json listing every golden path.",
  );
} else {
  const registry = JSON.parse(readFileSync(REGISTRY_PATH, "utf8"));
  for (const rel of registry.protectedGuardPaths ?? []) {
    if (!existsSync(join(ROOT, rel))) {
      fail(
        "ADR-004",
        rel,
        null,
        "Protected guard file listed in registry does not exist.",
        `Restore ${rel} or update spec/golden-paths/registry.json with full ADR review.`,
      );
    }
  }
  for (const gp of registry.paths ?? []) {
    for (const owner of gp.ownerFiles ?? []) {
      if (!existsSync(join(ROOT, owner))) {
        fail(
          "ADR-003",
          "spec/golden-paths/registry.json",
          null,
          `Golden path "${gp.id}" names missing owner file "${owner}".`,
          `Create ${owner} or update ownerFiles for "${gp.id}" in spec/golden-paths/registry.json.`,
        );
      }
    }
    for (const specKey of ["tla", "cfg", "brokenCfg"]) {
      const f = gp.formalSpec?.[specKey];
      if (!f || !existsSync(join(ROOT, f))) {
        fail(
          "ADR-003",
          "spec/golden-paths/registry.json",
          null,
          `Golden path "${gp.id}" is missing formalSpec.${specKey} (${f ?? "unset"}).`,
          `Create ${f ?? `spec/tla/${gp.id}.tla`} and run \`pnpm verify:tla\`.`,
        );
      }
    }
    for (const tf of gp.tests?.unit ?? []) {
      if (!existsSync(join(ROOT, tf))) {
        fail(
          "ADR-003",
          "spec/golden-paths/registry.json",
          null,
          `Golden path "${gp.id}" lists missing test file "${tf}".`,
          `Create ${tf} or update tests.unit for "${gp.id}".`,
        );
      }
    }
  }
}

// 6. ADR-003: Drift lock verification
if (failures.length === 0) {
  try {
    execFileSync(process.execPath, [join(ROOT, "scripts", "check-drift-lock.mjs")], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (err) {
    const out = `${err.stdout ?? ""}\n${err.stderr ?? ""}`.trim();
    fail(
      "ADR-003",
      "spec/drift-lock.json",
      null,
      out || "Drift lock failed.",
      "Review/update the affected TLA+ spec, run `pnpm verify:tla`, then `node scripts/check-drift-lock.mjs --write`.",
    );
  }
}

if (failures.length > 0) {
  console.error(`GUARDS FAILED (${failures.length} violation(s)):\n\n${failures.join("\n\n")}`);
  process.exit(1);
}

console.log(
  `PASS: All ADR-001..004 guards passed across ${codeFiles.length} code files and drift lock verified.`,
);
