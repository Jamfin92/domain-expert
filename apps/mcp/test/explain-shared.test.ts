import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as explain from "@psq/explain";
import { Workspace } from "../../server/src/workspace.js";
import * as brief from "../src/brief.js";
import * as common from "../src/common.js";
import * as flow from "../src/flow.js";
import * as walkthrough from "../src/walkthrough.js";
import { tools, type Ctx } from "../src/tools.js";

/**
 * The renderer has one definition, in `@psq/explain`: `apps/mcp` re-exports
 * it, and `psq explain` prints the same string the `walkthrough` tool returns.
 */
const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../../..");
const FIXTURES = resolve(repoRoot, "test/fixtures");
const GRAPH_FIXTURES = readdirSync(FIXTURES).filter((n) => n !== "not-a-project").sort();

/** Each CLI case spawns `node --import tsx`; vitest's 5 s default is too close. */
const CLI_TIMEOUT = 30_000;

let ctx: Ctx;
beforeEach(() => {
  ctx = { workspace: new Workspace() };
});
afterEach(() => ctx.workspace.closeAll());

describe("single definition", () => {
  it("apps/mcp re-exports @psq/explain's objects, not copies", () => {
    expect(common.LIMITS).toBe(explain.LIMITS);
    expect(common.blindSpots).toBe(explain.blindSpots);
    expect(common.cite).toBe(explain.cite);
    expect(common.cap).toBe(explain.cap);
    expect(common.withLimit).toBe(explain.withLimit);
    expect(common.repoHeadOf).toBe(explain.repoHeadOf);
    expect(common.graphDigestOf).toBe(explain.graphDigestOf);
    expect(brief.provenanceLine).toBe(explain.provenanceLine);
    expect(brief.INSTRUCTION).toBe(explain.INSTRUCTION);
    expect(flow.findFlow).toBe(explain.findFlow);
    expect(flow.rawRoute).toBe(explain.rawRoute);
    expect(walkthrough.HOW_TO_READ).toBe(explain.HOW_TO_READ);
    expect(walkthrough.WALKTHROUGH_BUDGET).toBe(explain.WALKTHROUGH_BUDGET);
  });
});

describe("repoNameOf", () => {
  it("equals Workspace.summarize().name on every graph fixture", { timeout: CLI_TIMEOUT }, () => {
    for (const name of GRAPH_FIXTURES) {
      const path = join(FIXTURES, name);
      const id = (tools.open_repo.run(ctx, { path }) as { id: string }).id;
      const repo = ctx.workspace.get(id)!;
      expect(explain.repoNameOf(repo.path), name).toBe(ctx.workspace.summarize(repo).name);
      expect(explain.repoNameOf(path), name).toBe(ctx.workspace.summarize(repo).name);
    }
  });
});

describe("psq explain equals the walkthrough tool", () => {
  const cli = (...args: string[]): { status: number | null; stdout: string } => {
    const r = spawnSync("node", ["--import", "tsx", resolve(repoRoot, "apps/cli/src/index.ts"), "explain", ...args], {
      cwd: repoRoot,
      encoding: "utf8",
    });
    return { status: r.status, stdout: r.stdout };
  };

  for (const name of ["mini-aspnet-routes", "mini-fullstack-react", "mini-types-only"]) {
    it(`whole repo: ${name}`, () => {
      const path = join(FIXTURES, name);
      tools.open_repo.run(ctx, { path });
      const tool = tools.walkthrough.run(ctx, {}) as string;
      const r = cli("--repo", path);
      expect(r.status).toBe(0);
      expect(r.stdout).toBe(tool);
    }, CLI_TIMEOUT);
  }

  it("one area and a depth: mini-aspnet-routes", () => {
    const path = join(FIXTURES, "mini-aspnet-routes");
    tools.open_repo.run(ctx, { path });
    const tool = tools.walkthrough.run(ctx, { area: "widgets", maxDepth: 2 }) as string;
    const r = cli("--repo", path, "--area", "widgets", "--depth", "2");
    expect(r.status).toBe(0);
    expect(r.stdout).toBe(tool);
  }, CLI_TIMEOUT);
});
