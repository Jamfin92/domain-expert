import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { identityFor, renderWalkthrough, repoNameOf, type WalkthroughArgs } from "@psq/explain";
import { extract, EXTRACTOR_VERSION } from "@psq/extract";
import { areasFor } from "@psq/graph";

/**
 * `psq explain` prints the walkthrough `@psq/explain` renders, byte for byte,
 * and nothing else. That it also equals the MCP `walkthrough` tool's string is
 * checked in `apps/mcp/test/explain-shared.test.ts` (this test must not import
 * `apps/mcp`). Fixture paths are absolute, as in `graph.test.ts`.
 */
const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../../..");
const FIXTURES = resolve(repoRoot, "test/fixtures");
const ROUTES = resolve(FIXTURES, "mini-aspnet-routes");
const FULLSTACK = resolve(FIXTURES, "mini-fullstack-react");
const NO_ROUTES = resolve(FIXTURES, "mini-types-only");

/** Each case spawns `node --import tsx` (about 2 s under the full suite); vitest's 5 s default is too close. */
const CLI_TIMEOUT = 30_000;

const tmps: string[] = [];
afterAll(() => {
  for (const d of tmps) rmSync(d, { recursive: true, force: true });
});

function psq(...args: string[]): { status: number | null; stdout: string; stderr: string } {
  const r = spawnSync("node", ["--import", "tsx", resolve(repoRoot, "apps/cli/src/index.ts"), "explain", ...args], {
    cwd: repoRoot,
    encoding: "utf8",
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

/** What the CLI should print: the package renderer, in-process, over the same inputs. */
function inProcess(repo: string, args: WalkthroughArgs = {}): string {
  const graph = extract(repo);
  return renderWalkthrough({ graph, name: repoNameOf(repo), identity: identityFor(repo, graph, EXTRACTOR_VERSION) }, args);
}

describe("psq explain", () => {
  it("prints exactly the renderer's markdown for the whole repo, with no colour", () => {
    for (const repo of [ROUTES, FULLSTACK]) {
      const r = psq("--repo", repo);
      expect(r.status).toBe(0);
      expect(r.stdout).toBe(inProcess(repo));
      expect(r.stdout).not.toMatch(/\x1b\[/);
      expect(r.stdout.endsWith("\n")).toBe(true);
      expect(r.stdout.endsWith("\n\n\n")).toBe(false);
    }
  }, CLI_TIMEOUT);

  it("--area prints only that area", () => {
    const keys = areasFor(extract(ROUTES)).areas.map((a) => a.key);
    expect(keys.length).toBeGreaterThan(1);
    const [key, other] = keys as [string, string];
    const r = psq("--repo", ROUTES, "--area", key);
    expect(r.status).toBe(0);
    expect(r.stdout).toBe(inProcess(ROUTES, { area: key }));
    expect(r.stdout).toContain(`— area \`${key}\``);
    const areaHeads = r.stdout.split("\n").filter((l) => l.startsWith("### "));
    expect(areaHeads).toHaveLength(1);
    expect(areaHeads[0]).toMatch(new RegExp(`^### \`${key}\` `));
    expect(r.stdout).not.toContain(`### \`${other}\``);
  }, CLI_TIMEOUT);

  it("refuses an unknown --area with exit 2 and lists the valid keys", () => {
    const keys = areasFor(extract(ROUTES)).areas.map((a) => a.key);
    const r = psq("--repo", ROUTES, "--area", "no-such-area");
    expect(r.status).toBe(2);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain(`No area "no-such-area". Areas: ${keys.join(", ")}.`);
  }, CLI_TIMEOUT);

  it("refuses a --depth that is not 0-10, empty or missing, with exit 2", () => {
    for (const bad of [["--depth", "11"], ["--depth", "x"], ["--depth", ""], ["--depth"], ["--depth", "--area", "widgets"]]) {
      const r = psq("--repo", ROUTES, ...bad);
      expect(r.status, bad.join(" ")).toBe(2);
      expect(r.stdout, bad.join(" ")).toBe("");
    }
  }, CLI_TIMEOUT * 2);

  it("refuses --area or --out with no value, with exit 2", () => {
    for (const bad of [["--area"], ["--out"], ["--out", "--depth", "1"]]) {
      const r = psq("--repo", ROUTES, ...bad);
      expect(r.status, bad.join(" ")).toBe(2);
      expect(r.stdout, bad.join(" ")).toBe("");
    }
  }, CLI_TIMEOUT * 2);

  it("accepts --depth 0 and follows no calls", () => {
    const r = psq("--repo", ROUTES, "--depth", "0");
    expect(r.status).toBe(0);
    expect(r.stdout).toBe(inProcess(ROUTES, { maxDepth: 0 }));
    expect(r.stdout).toContain("calls followed to depth 0.");
  }, CLI_TIMEOUT);

  it("--out writes exactly what stdout carries and prints only the wrote line", () => {
    const dir = mkdtempSync(resolve(tmpdir(), "psq-cli-explain-"));
    tmps.push(dir);
    const file = resolve(dir, "nested/walkthrough.md");
    const plain = psq("--repo", FULLSTACK);
    const r = psq("--repo", FULLSTACK, "--out", file);
    expect(r.status).toBe(0);
    expect(r.stdout).toBe(`wrote ${file}\n`);
    expect(readFileSync(file, "utf8")).toBe(plain.stdout);
  }, CLI_TIMEOUT);

  it("refuses a --repo that is missing or not a directory with exit 2, and still prints a real one", () => {
    const dir = mkdtempSync(resolve(tmpdir(), "psq-cli-explain-"));
    tmps.push(dir);
    const file = resolve(dir, "not-a-dir.txt");
    writeFileSync(file, "x");
    for (const bad of ["/nonexistent/x", file]) {
      const r = psq("--repo", bad);
      expect(r.status, bad).toBe(2);
      expect(r.stdout, bad).toBe("");
      expect(r.stderr, bad).toContain(`psq: --repo ${bad} is not a directory`);
    }
    const ok = psq("--repo", ROUTES);
    expect(ok.status).toBe(0);
    expect(ok.stdout).toBe(inProcess(ROUTES));
  }, CLI_TIMEOUT * 2);

  it("exits 0 on a repo with no routes and says so", () => {
    const r = psq("--repo", NO_ROUTES);
    expect(r.status).toBe(0);
    expect(r.stdout).toBe(inProcess(NO_ROUTES));
    expect(r.stdout.split("\n")).toContain("no routes read");
  }, CLI_TIMEOUT);
});
