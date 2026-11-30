import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatEditorTarget, resolveAllowedEditorPath } from "../src/open-path.js";

describe("resolveAllowedEditorPath", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  function mkDir(prefix: string): string {
    const d = mkdtempSync(join(tmpdir(), prefix));
    dirs.push(d);
    return d;
  }

  it("allows an existing file inside an open repo and rejects anything outside", () => {
    const repo = mkDir("psq-open-repo-");
    const outside = mkDir("psq-open-out-");
    mkdirSync(join(repo, "src"));
    const insideFile = join(repo, "src", "app.ts");
    const outsideFile = join(outside, "secret.txt");
    writeFileSync(insideFile, "export {};\n");
    writeFileSync(outsideFile, "nope\n");

    expect(resolveAllowedEditorPath(insideFile, [repo])).not.toBeNull();
    expect(resolveAllowedEditorPath(outsideFile, [repo])).toBeNull();
    expect(resolveAllowedEditorPath(join(repo, "src", "..", "..", "etc", "passwd"), [repo])).toBeNull();
    expect(resolveAllowedEditorPath(repo, [repo])).toBeNull();
    expect(resolveAllowedEditorPath("src/app.ts", [repo])).toBeNull();
    expect(resolveAllowedEditorPath("", [repo])).toBeNull();
    expect(resolveAllowedEditorPath(`${insideFile}\0`, [repo])).toBeNull();
  });

  it("blocks symlinks inside an open repo that escape outside it", () => {
    const repo = mkDir("psq-open-sym-repo-");
    const outside = mkDir("psq-open-sym-out-");
    const target = join(outside, "secret.txt");
    writeFileSync(target, "secret\n");
    const link = join(repo, "leak.txt");
    symlinkSync(target, link);

    expect(resolveAllowedEditorPath(link, [repo])).toBeNull();
  });

  it("formats only positive integer line numbers", () => {
    expect(formatEditorTarget("/a/b.ts", 42)).toBe("/a/b.ts:42");
    expect(formatEditorTarget("/a/b.ts", 0)).toBe("/a/b.ts");
    expect(formatEditorTarget("/a/b.ts", -5)).toBe("/a/b.ts");
    expect(formatEditorTarget("/a/b.ts", 1.5)).toBe("/a/b.ts");
    expect(formatEditorTarget("/a/b.ts", "42")).toBe("/a/b.ts");
  });
});
