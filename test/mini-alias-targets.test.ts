import { describe, expect, it } from "vitest";
import { extract } from "@psq/extract";
import { MINI_ALIAS_TARGETS } from "./fixtures.js";

/**
 * A shape's `fields` are properties the repo declared. Every expectation below
 * was written by hand from `test/fixtures/mini-alias-targets/src/aliases.ts`
 * (and, for `DateCounters`, from TypeScript's own `lib.es5.d.ts` and
 * `lib.scripthost.d.ts`), not copied from psq's output.
 */

const g = extract(MINI_ALIAS_TARGETS);
const FILE = "src/aliases.ts";

const shape = (name: string) => g.shapes.find((s) => s.name === name && s.file === FILE);

/** Primitives, library types and tuples: nothing the repo declared, so no shape. */
const NO_SHAPE = [
  "AliasString",
  "AliasNumber",
  "AliasBoolean",
  "AliasBigint",
  "AliasTemplate",
  "AliasNumericUnion",
  "AliasNumericEnum",
  "AliasStringArray",
  "AliasReadonlyArray",
  "AliasTuple",
  "AliasNamedTuple",
  "AliasDate",
  "AliasMap",
  "AliasPromise",
  "AliasPartialDate",
  "AliasArrayOrFunction",
];

/** No shape at the base either: the controls. */
const NO_SHAPE_CONTROLS = ["AliasNullableString", "AliasFunction"];

interface Expected {
  kind: string;
  fields: string[];
  members: string[];
  discriminator: string | null;
}

/** `Record<keyof Date, number>`: every named key of Date, sorted. The
 *  `[Symbol.toPrimitive]` key is a symbol, which psq never records as a field. */
const DATE_KEYS = [
  // lib.es5.d.ts
  "getDate", "getDay", "getFullYear", "getHours", "getMilliseconds", "getMinutes",
  "getMonth", "getSeconds", "getTime", "getTimezoneOffset", "getUTCDate", "getUTCDay",
  "getUTCFullYear", "getUTCHours", "getUTCMilliseconds", "getUTCMinutes", "getUTCMonth",
  "getUTCSeconds", "setDate", "setFullYear", "setHours", "setMilliseconds", "setMinutes",
  "setMonth", "setSeconds", "setTime", "setUTCDate", "setUTCFullYear", "setUTCHours",
  "setUTCMilliseconds", "setUTCMinutes", "setUTCMonth", "setUTCSeconds", "toDateString",
  "toISOString", "toJSON", "toLocaleDateString", "toLocaleString", "toLocaleTimeString",
  "toString", "toTimeString", "toUTCString", "valueOf",
  // lib.scripthost.d.ts, part of the fallback program's default library
  "getVarDate",
].sort((a, b) => a.localeCompare(b));

const KEPT: Record<string, Expected> = {
  Status: { kind: "type-alias", fields: [], members: ["draft", "live", "archived"], discriminator: null },
  StringEnum: { kind: "enum", fields: [], members: ["Red", "Blue"], discriminator: null },
  NumericEnum: { kind: "enum", fields: [], members: ["Low", "High"], discriminator: null },
  AliasStringEnum: { kind: "type-alias", fields: [], members: ["red", "blue"], discriminator: null },
  Point: { kind: "type-alias", fields: ["x", "y"], members: [], discriminator: null },
  NamedPoint: { kind: "type-alias", fields: ["label", "x", "y"], members: [], discriminator: null },
  Figure: { kind: "type-alias", fields: ["kind"], members: [], discriminator: "kind" },
  PartialPoint: { kind: "type-alias", fields: ["x", "y"], members: [], discriminator: null },
  PickNamed: { kind: "type-alias", fields: ["label", "x"], members: [], discriminator: null },
  OmitNamed: { kind: "type-alias", fields: ["label", "x"], members: [], discriminator: null },
  RecordAB: { kind: "type-alias", fields: ["a", "b"], members: [], discriminator: null },
  AppError: { kind: "interface", fields: ["code"], members: [], discriminator: null },
  UserId: { kind: "type-alias", fields: ["brand"], members: [], discriminator: null },
  DateCounters: { kind: "type-alias", fields: DATE_KEYS, members: [], discriminator: null },
};

describe("a shape's fields are only properties the repo declares", () => {
  it("records no shape for an alias of a primitive, a library type or a tuple", () => {
    const present = NO_SHAPE.filter((name) => shape(name) !== undefined);
    expect(present).toEqual([]);
  });

  it("records no shape for a nullable primitive or a plain function type (controls)", () => {
    const present = NO_SHAPE_CONTROLS.filter((name) => shape(name) !== undefined);
    expect(present).toEqual([]);
  });

  for (const [name, want] of Object.entries(KEPT)) {
    it(`keeps ${name} exactly as declared`, () => {
      const s = shape(name);
      expect(s, `${name} is missing`).toBeDefined();
      expect({
        kind: s!.kind,
        fields: s!.fields.map((f) => f.name),
        members: s!.members,
        discriminator: s!.discriminator,
      }).toEqual(want);
    });
  }

  it("records exactly the shapes in the table, and nothing else", () => {
    const names = g.shapes.filter((s) => s.file === FILE).map((s) => s.name).sort();
    expect(names).toEqual(Object.keys(KEPT).sort());
  });

  it("marks Partial<Point>'s fields optional and keeps their declared types", () => {
    const fields = shape("PartialPoint")!.fields;
    expect(fields.map((f) => [f.name, f.optional])).toEqual([["x", true], ["y", true]]);
    expect(fields.map((f) => f.baseType)).toEqual(["number", "number"]);
  });
});
