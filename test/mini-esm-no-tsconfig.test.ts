import { describe, expect, it } from "vitest";
import { extract } from "@psq/extract";
import { MINI_ESM_NO_TSCONFIG } from "./fixtures.js";

/**
 * Fallback import resolution for ESM repos without a root `tsconfig.json` (F0).
 *
 * `test/fixtures/mini-esm-no-tsconfig/` has `"type": "module"`, no tsconfig,
 * `b.ts` exporting `interface B { b: number }`, and `a.ts` with an extensionless
 * `import type { B } from "./b"; export interface A { b: Partial<B> }`.
 * Under `NodeNext`, the checker fails to resolve `"./b"` (TS2835) and `A.b`
 * degrades to `"B"` instead of `"Partial<B>"`.
 */
describe("ESM repo without a root tsconfig resolves extensionless relative imports", () => {
  it("resolves Partial<B> across an extensionless relative import", () => {
    const g = extract(MINI_ESM_NO_TSCONFIG);
    const a = g.shapes.find((s) => s.name === "A" && s.file === "a.ts");
    const b = g.shapes.find((s) => s.name === "B" && s.file === "b.ts");

    expect(a, "shape A is missing").toBeDefined();
    expect(b, "shape B is missing").toBeDefined();

    const fieldA = a!.fields.find((f) => f.name === "b");
    expect(fieldA, "field A.b is missing").toBeDefined();
    expect(fieldA!.type).toBe("Partial<B>");
    expect(b!.fields.map((f) => [f.name, f.type])).toEqual([["b", "number"]]);
  });
});
