/**
 * One exported type per case: what a shape's `fields` may hold when an alias
 * or interface points at a primitive, a library type, or the repo's own types.
 *
 * A field is a property this repo declared (or a synthetic key from a mapped
 * type such as `Record`). A member of `String.prototype`, `Array.prototype`,
 * `Date` or `Error` is not, and a tuple's `0`, `1` and `length` are not.
 *
 * No tsconfig and no package.json, like mini-types-only: extraction reads it
 * through the fallback program, whose default library includes the DOM and
 * scripthost declarations (that is where `Date.getVarDate` comes from).
 */

// ---- Primitives and library types: no shape -------------------------------

export type AliasString = string;
export type AliasNumber = number;
export type AliasBoolean = boolean;
export type AliasBigint = bigint;
export type AliasTemplate = `user-${string}`;
export type AliasNumericUnion = 1 | 2 | 3 | 4;

export enum NumericEnum {
  Low,
  High,
}
export type AliasNumericEnum = NumericEnum;

export type AliasStringArray = string[];
export type AliasReadonlyArray = readonly string[];
export type AliasTuple = [string, number];
export type AliasNamedTuple = [id: string, count: number];
export type AliasDate = Date;
export type AliasMap = Map<string, number>;
export type AliasPromise = Promise<string>;
export type AliasPartialDate = Partial<Date>;
export type AliasArrayOrFunction = string[] | (() => void);

// ---- Controls: no shape at the base either --------------------------------

export type AliasNullableString = string | null;
export type AliasFunction = (id: string) => number;

// ---- The repo's own types: unchanged --------------------------------------

export type Status = "draft" | "live" | "archived";

export enum StringEnum {
  Red = "red",
  Blue = "blue",
}
export type AliasStringEnum = StringEnum;

export type Point = {
  x: number;
  y: number;
};

export type NamedPoint = Point & { label: string };

export type Figure =
  | { kind: "circle"; radius: number }
  | { kind: "square"; side: number };

export type PartialPoint = Partial<Point>;
export type PickNamed = Pick<NamedPoint, "x" | "label">;
export type OmitNamed = Omit<NamedPoint, "y">;
export type RecordAB = Record<"a" | "b", number>;

// ---- Pinned on purpose -----------------------------------------------------

/** Extends a library type: only `code` is this repo's. */
export interface AppError extends Error {
  code: string;
}

/** A branded primitive: only `brand` is this repo's. */
export type UserId = string & { readonly brand: unique symbol };

/** Synthetic keys from a mapped type have no declaration, and stay. */
export type DateCounters = Record<keyof Date, number>;
