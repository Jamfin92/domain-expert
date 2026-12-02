import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { extract, EXTRACTOR_VERSION } from "@psq/extract";
import { graphDigestOf, identityFor, renderWalkthrough, repoNameOf } from "../src/index.js";

/**
 * The renderer runs from a bare graph and an identity: no Workspace, no
 * server, no MCP. The MCP adapter's own tests (`apps/mcp/test/walkthrough.test.ts`)
 * and the goldens prove the tool output did not change.
 */
const FIXTURES = resolve(dirname(fileURLToPath(import.meta.url)), "../../../test/fixtures");
const FIXTURE = join(FIXTURES, "mini-aspnet-routes");

const tmps: string[] = [];
afterAll(() => {
  for (const d of tmps) rmSync(d, { recursive: true, force: true });
});

describe("renderWalkthrough without a Workspace", () => {
  it("renders the walkthrough from a graph, a name and an identity", () => {
    const graph = extract(FIXTURE);
    const md = renderWalkthrough({
      graph,
      name: "mini-aspnet-routes",
      identity: { repoHead: null, extractorVersion: 7, graphDigest: "d".repeat(64) },
    });
    expect(md.startsWith("# Walkthrough: mini-aspnet-routes\n\n> snapshot: none · extractor 7 · graph dddd")).toBe(true);
    expect(md).toContain("## Journeys by area");
    expect(md).toContain("## What psq cannot see");
    expect(md.endsWith("\n")).toBe(true);
  });

  it("refuses an unknown area and lists the real ones", () => {
    const graph = extract(FIXTURE);
    const identity = identityFor(FIXTURE, graph, EXTRACTOR_VERSION);
    expect(() => renderWalkthrough({ graph, name: "x", identity }, { area: "no-such-area" })).toThrow(
      /^No area "no-such-area"\. Areas: /,
    );
  });
});

describe("identityFor", () => {
  it("has a null repoHead outside git and a digest that does not depend on where the repo sits", () => {
    const dir = mkdtempSync(resolve(tmpdir(), "psq-explain-id-"));
    tmps.push(dir);
    cpSync(FIXTURE, dir, { recursive: true });
    const a = identityFor(dir, extract(dir), EXTRACTOR_VERSION);
    const b = identityFor(dir, extract(dir), EXTRACTOR_VERSION);
    expect(a.repoHead).toBeNull();
    expect(a.extractorVersion).toBe(EXTRACTOR_VERSION);
    expect(a.graphDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(b.graphDigest).toBe(a.graphDigest);
    // The digest drops the absolute `repo` path: the same files elsewhere digest the same.
    expect(identityFor(FIXTURE, extract(FIXTURE), EXTRACTOR_VERSION).graphDigest).toBe(a.graphDigest);
  });

  it("names the commit and subfolder when the fixture sits in a git checkout", () => {
    const graph = extract(FIXTURE);
    const id = identityFor(FIXTURE, graph, EXTRACTOR_VERSION);
    // A source tarball has no git; the null case is pinned above.
    if (id.repoHead !== null) {
      expect(id.repoHead.commit).toMatch(/^[0-9a-f]{40,64}$/);
      expect(id.repoHead.prefix).toMatch(/test\/fixtures\/mini-aspnet-routes\/$/);
    }
    expect(id.graphDigest).toBe(graphDigestOf(graph));
  });
});

describe("repoNameOf", () => {
  it("is the last non-empty path segment, as Workspace.summarize names a repo", () => {
    expect(repoNameOf("/a/b/repo")).toBe("repo");
    expect(repoNameOf("/a/b/repo/")).toBe("repo");
    expect(repoNameOf("/")).toBe("/");
  });
});
