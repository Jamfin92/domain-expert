import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Workspace } from "../../server/src/workspace.js";
import { tools, type Ctx } from "../src/tools.js";

/**
 * Goldens: the full `brief` and `walkthrough` tool outputs for two fixtures,
 * generated once from master `1dc32bf` before the renderer moved to
 * `@psq/explain`. The `> snapshot:` line names the checkout's commit and the
 * graph digest, so it is replaced by a placeholder on both sides.
 *
 * `PSQ_UPDATE_GOLDEN=1` rewrites the files; without it a difference fails.
 */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = resolve(here, "../../../test/fixtures");
const GOLDEN = resolve(here, "golden");
const UPDATE = process.env.PSQ_UPDATE_GOLDEN === "1";

const SNAPSHOT = /^> snapshot: .*$/gm;
const normalize = (s: string): string => s.replace(SNAPSHOT, "> snapshot: <placeholder>");

let ctx: Ctx;
beforeEach(() => {
  ctx = { workspace: new Workspace() };
});
afterEach(() => ctx.workspace.closeAll());

describe("golden tool output", () => {
  for (const fixture of ["mini-aspnet-routes", "mini-fullstack-react"]) {
    for (const tool of ["brief", "walkthrough"] as const) {
      it(`${tool} on ${fixture} is unchanged`, () => {
        tools.open_repo.run(ctx, { path: join(FIXTURES, fixture) });
        const actual = normalize(tools[tool].run(ctx, {}) as string);
        const file = join(GOLDEN, `${fixture}.${tool}.md`);
        if (UPDATE) {
          mkdirSync(GOLDEN, { recursive: true });
          writeFileSync(file, actual);
        }
        expect(existsSync(file), `missing golden ${file}; run with PSQ_UPDATE_GOLDEN=1`).toBe(true);
        expect(actual).toBe(normalize(readFileSync(file, "utf8")));
      });
    }
  }
});
