#!/usr/bin/env node
/**
 * Runs TLC on every golden-path TLA+ specification in `spec/golden-paths/registry.json`:
 *   1. Valid config (`*.cfg`) MUST succeed with 0 errors.
 *   2. Broken config (`*.broken.cfg`) MUST fail with an invariant violation,
 *      proving the spec catches real bugs.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");

function findTlaJar() {
  const candidates = [
    process.env["TLA2TOOLS_JAR"],
    join(homedir(), ".cache", "tla", "tla2tools.jar"),
    "/usr/local/share/tla/tla2tools.jar",
    "/opt/tla/tla2tools.jar",
  ].filter(Boolean);
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return null;
}

function runTlc(jar, tlaFile, cfgFile, metaDir) {
  mkdirSync(metaDir, { recursive: true });
  try {
    const out = execFileSync(
      "java",
      [
        "-XX:+UseParallelGC",
        "-cp",
        jar,
        "tlc2.TLC",
        "-workers",
        "1",
        "-deadlock",
        "-cleanup",
        "-noGenerateSpecTE",
        "-metadir",
        metaDir,
        "-config",
        cfgFile,
        tlaFile,
      ],
      { cwd: metaDir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
    return { ok: true, output: out };
  } catch (err) {
    const stdout = typeof err.stdout === "string" ? err.stdout : "";
    const stderr = typeof err.stderr === "string" ? err.stderr : "";
    return { ok: false, output: `${stdout}\n${stderr}` };
  }
}

const jar = findTlaJar();
if (!jar) {
  console.error(
    "FAIL: tla2tools.jar not found. Set TLA2TOOLS_JAR or install to ~/.cache/tla/tla2tools.jar.",
  );
  process.exit(1);
}

const filterPath = process.argv[2];
const registryPath = join(ROOT, "spec", "golden-paths", "registry.json");
const registry = JSON.parse(readFileSync(registryPath, "utf8"));
const paths = filterPath
  ? registry.paths.filter((p) => p.id === filterPath)
  : registry.paths;

if (paths.length === 0) {
  console.error(`FAIL: No golden path matched filter "${filterPath}".`);
  process.exit(1);
}

let failures = 0;
const tmpBase = mkdtempSync(join(tmpdir(), "psq-tlc-"));

try {
  for (const gp of paths) {
    const tlaFile = join(ROOT, gp.formalSpec.tla);
    const validCfg = join(ROOT, gp.formalSpec.cfg);
    const brokenCfg = join(ROOT, gp.formalSpec.brokenCfg);

    for (const f of [tlaFile, validCfg, brokenCfg]) {
      if (!existsSync(f)) {
        console.error(`FAIL [${gp.id}]: missing formal spec file ${f}. Create it before running TLC.`);
        failures += 1;
      }
    }
    if (!existsSync(tlaFile) || !existsSync(validCfg) || !existsSync(brokenCfg)) continue;

    const validRes = runTlc(jar, tlaFile, validCfg, join(tmpBase, `${gp.id}-valid`));
    if (!validRes.ok || !validRes.output.includes("Model checking completed. No error has been found.")) {
      console.error(`FAIL [${gp.id}]: valid spec ${gp.formalSpec.cfg} did not pass TLC:\n${validRes.output}`);
      failures += 1;
    } else {
      const states = validRes.output.match(/(\d+) distinct states found/)?.[1] ?? "?";
      console.log(`PASS [${gp.id}]: ${gp.formalSpec.tla} (${states} distinct states, 0 errors)`);
    }

    const brokenRes = runTlc(jar, tlaFile, brokenCfg, join(tmpBase, `${gp.id}-broken`));
    const violated = !brokenRes.ok && /Invariant .* is violated/i.test(brokenRes.output);
    if (!violated) {
      console.error(
        `FAIL [${gp.id}]: broken config ${gp.formalSpec.brokenCfg} MUST violate an invariant to prove the check catches bugs, but it did not.\n${brokenRes.output}`,
      );
      failures += 1;
    } else {
      const inv = brokenRes.output.match(/Invariant (\S+) is violated/i)?.[1] ?? "unknown";
      console.log(`PASS [${gp.id}]: ${gp.formalSpec.brokenCfg} caught bug (violated ${inv})`);
    }
  }
} finally {
  rmSync(tmpBase, { recursive: true, force: true });
}

if (failures > 0) {
  console.error(`\nTLA+ verification failed with ${failures} error(s).`);
  process.exit(1);
}
console.log(`\nAll ${paths.length} golden-path TLA+ specs passed (and all ${paths.length} broken configs failed as required).`);
