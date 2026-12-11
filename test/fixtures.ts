import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));

/** Self-contained fixtures committed to this repo. Always present. */
export const MINI_EFCORE = resolve(here, "fixtures/mini-efcore");

/**
 * A context written with a C# 12 primary constructor AND a base constructor
 * argument list — `: DbContext(options), ILibraryContext` — plus a record with
 * base arguments and a class listing an interface after one. Every one of
 * those headers used to truncate at the `(`, so the type reached the graph
 * with no members, no methods and no further bases, and the entity model came
 * back empty with zero warnings. The only hermetic gate on that.
 *
 * Kept separate from MINI_EFCORE deliberately: adding a second context there
 * fires the multiple-DbContext warning, and mini.test.ts asserts an empty
 * warning list twice.
 */
export const MINI_EFCORE_PRIMARY_CTOR = resolve(here, "fixtures/mini-efcore-primary-ctor");

/**
 * The H-b1 fixture: the only hermetic input on which `entityRefs` is non-empty.
 *
 * Self-contained and namespace-consistent, and every negative gate in
 * `packages/extract/test/entity-refs.test.ts` has its positive control inside
 * THIS graph — a "yields nothing" assertion that shares no run with a "yields
 * something" one passes just as well on a walker that emits nothing at all.
 *
 * Three constructs exist here for no reason other than sort-key reachability,
 * each the ONLY tie of its kind in the fixture:
 *   - `Student created = _db.Students.Add(...)` ties on entity+file+line and
 *     separates on `via`
 *   - `Zulu`/`Alpha`, two methods on one physical line, tie on
 *     entity+file+line+via and separate on `method`
 *   - `CourseAudit`/`CourseAdmin`, two TYPES on one physical line with
 *     same-named methods, tie on everything but `type` (added in review
 *     round 1, when `type` turned out to be deduped on but never compared)
 * Each is written in DESCENDING order, which is the part that matters: a tie
 * already ascending is a no-op under a stable sort, so it proves nothing.
 * `_Stale/` is named with a leading underscore for a fourth reason — it is
 * the only path pair ICU and code-unit collation order differently.
 *
 * Kept separate from MINI_EFCORE deliberately, and MINI_EFCORE keeps its own
 * job: it has no method bodies at all outside `OnModelCreating`, which makes
 * it the control for the D-Hb-5 exclusion (G21).
 */
export const MINI_EFCORE_REFS = resolve(here, "fixtures/mini-efcore-refs");

/**
 * The positive control for both new warnings, and a separate directory for the
 * same reason: a DbSet-less context alongside MINI_EFCORE_PRIMARY_CTOR's would
 * make `contexts.length === 2` and fire the multiple-context warning instead.
 *
 * Holds a context that contributes no entities at all, and a type whose header
 * the reader genuinely cannot consume (`global::`-qualified base). A warning
 * never triggered in a test is a warning that may not work.
 */
export const MINI_EFCORE_EMPTY_CONTEXT = resolve(here, "fixtures/mini-efcore-empty-context");

/**
 * The Node counterpart. Resolves `zod` and `express` through this repo's own
 * node_modules, which is the only way the zod and route readers can be covered
 * without vendoring a dependency tree into a fixture.
 */
export const MINI_NODE = resolve(here, "fixtures/mini-node");

/**
 * A Node repo with both halves: an express server and an HTTP-calling client.
 * No corpus repo has both, so this fixture is the only gate on the client-call
 * reader and its route matching (M5a).
 */
export const MINI_FULLSTACK = resolve(here, "fixtures/mini-fullstack");

/**
 * The only fixture holding C# and React together, and the gate on full-stack
 * detection and the two-root merge.
 *
 * Three things it is a control for, in order of how easily they break:
 *
 * 1. **The aliased import.** `client/` carries the only `tsconfig.json` — the
 *    fixture root has none — and ProductList reaches its `fetch` ONLY through
 *    `@/services/products`. Read the TypeScript side from the fixture root and
 *    the alias does not resolve, so the call comes back `components: []`.
 *    Measured: every other number in this fixture is byte-identical either way
 *    (same 2 shapes, same 1 component, same 1 call, same file paths). The
 *    attribution assertion is the whole control; a count-based test would pass
 *    against a broken root selection.
 * 2. **The shared DTO name.** `ProductDto` is declared once in C# and once in
 *    TypeScript, differing only in field casing. A merge that deduped shapes by
 *    name would delete a real fact.
 * 3. **The rewritten schema warning.** The node reader always says "no schema
 *    here" on a client, and that is false of the merged graph.
 */
export const MINI_FULLSTACK_CSHARP = resolve(here, "fixtures/mini-fullstack-csharp");

/**
 * A Vite-shaped React client: solution-style tsconfig (project references,
 * `@/*` paths), components, hooks, services. The only hermetic gate on
 * project-reference resolution and component attribution (M5b).
 */
export const MINI_REACT = resolve(here, "fixtures/mini-react");

/**
 * The only fixture where a client call is BOTH attributed to a component and
 * matched to a route. Measured during planning, no existing fixture yields
 * that conjunction: `mini-fullstack` is matched-but-unattributed throughout
 * and `mini-react` attributed-but-unmatched, so the matched-route cell of an
 * attributed row — the one thing the Dashboard panel exists to show — had no
 * positive control anywhere.
 *
 * Built to hold at least one row of every kind the panel renders: attributed
 * and matched (`src/components/admin/Card.tsx`), attributed and unmatched
 * (`src/components/shop/Card.tsx`), unattributed and matched
 * (`src/lib/boot.ts`, module scope), and one call attributed to TWO components
 * at once (`src/lib/save-card.ts`, a helper both `Card`s import).
 *
 * FOUR components in two same-named pairs — `Card` and `Panel`, one of each
 * per directory — so every component takes the display-label rule's
 * disambiguating branch. That is deliberate on both sides: the web panel keeps
 * the file extension in its label, the quiz drops it (`normalize()` would
 * otherwise collapse every choice to `tsx)`), and neither branch has any other
 * hermetic control.
 *
 * The per-component call counts are 3 / 2 / 2 / 1 (admin/Panel, admin/Card,
 * shop/Card, shop/Panel), a strictly unique top: this is also the only
 * hermetic input on which `@psq/quiz`'s `client.busiest` generator fires, the
 * corpus repo that exercises it being gitignored.
 *
 * Carries NO tsconfig and uses relative imports only, on purpose: the three
 * fixtures whose client TS uses `@/` aliases are excluded from the root
 * tsconfig one by one, and extraction's fallback `walk()` program reads a
 * tsconfig-free React tree fine.
 */
export const MINI_FULLSTACK_REACT = resolve(here, "fixtures/mini-fullstack-react");

/**
 * Two referenced projects with EQUAL file counts and reversed declaration
 * order, so the winner can only come from the explicit lexicographic
 * tiebreak — never from reference order or sort stability.
 */
export const MINI_SOLUTION_TIE = resolve(here, "fixtures/mini-solution-tie");

/**
 * TypeScript interfaces and a zod object, and nothing else: no CREATE TABLE,
 * no express, no .NET. psq reads 3 shapes and 0 entities from it, with the
 * one "No CREATE TABLE statement was found" warning. The only hermetic input
 * for the MCP's 0-entity path: `Workspace.open` refuses it by default and the
 * MCP opens it with `allowEmpty`; its results carry `coverage` (per-facet
 * status and reason) instead of a refusal.
 *
 * It sits inside this checkout, so `git rev-parse --show-prefix` is non-empty
 * on it: the subfolder-of-a-larger-repo case of `repoHead`.
 *
 * Carries NO tsconfig and no package.json, like MINI_FULLSTACK_REACT: it
 * compiles under the root tsconfig's `test/**\/*.ts`, and extraction's
 * fallback `walk()` program reads it.
 */
export const MINI_TYPES_ONLY = resolve(here, "fixtures/mini-types-only");

/**
 * One exported type per case of an alias or interface whose target is a
 * primitive, a library type, a tuple, or the repo's own types. The gate on
 * "a shape's fields are only properties the repo declares": before it,
 * `type X = string` became a shape with the 49 members of `String.prototype`.
 *
 * Carries NO tsconfig and no package.json, like MINI_TYPES_ONLY, so it is
 * read through the fallback program. A dependency case (types under
 * `node_modules`) cannot live here, because `node_modules` is gitignored.
 */
export const MINI_ALIAS_TARGETS = resolve(here, "fixtures/mini-alias-targets");

/**
 * An ESM TypeScript package (`"type": "module"`) with no root `tsconfig.json`
 * and an extensionless relative import (`import type { B } from "./b"`). The
 * gate on fallback import resolution (F0): under `NodeNext`, the import fails
 * with TS2835 and `Partial<B>` collapses to `B`; under `Bundler`, it resolves
 * to `Partial<B>`.
 */
export const MINI_ESM_NO_TSCONFIG = resolve(here, "fixtures/mini-esm-no-tsconfig");

/** Neither of the above, so psq must say so rather than report an empty repo. */
export const NOT_A_PROJECT = resolve(here, "fixtures/not-a-project");

/**
 * Real repos on the developer's machine, used to validate extraction against
 * ground truth psq did not produce (an EF migration snapshot, a live schema).
 * They are private and not part of this repo, so both the paths and the
 * ground-truth expectations live in a gitignored `test/corpus.local.json`
 * (shape documented by `test/corpus.local.example.json`). Corpus tests skip
 * when the config or a repo is absent rather than failing for a reason
 * unrelated to the code.
 */
export type CorpusKey = "repoA" | "repoAClient" | "repoB" | "repoC" | "repoD" | "repoE";

export interface CorpusRepo {
  /** Absolute path to the repo (or the project directory inside it). */
  path: string;
  /** Repo-relative path to the single pinned DDL file, where one exists.
   *  Pinned so the oracle reads one known file instead of reimplementing the
   *  extractor's file selection. Drift mode the pin does not catch: if the
   *  repo adds a second DDL file, the extractor sees the extra tables and the
   *  oracle does not, and the failure will look like a psq bug rather than a
   *  stale pin. */
  ddl?: string;
  /** Ground-truth expectations, grouped by the test file that consumes them.
   *  Data, not code: no name from a private repo may appear in a committed
   *  test. */
  expect: {
    node?: CorpusNodeExpect;
    dotnet?: CorpusDotnetExpect;
    structure?: CorpusStructureExpect;
    fluent?: CorpusFluentExpect;
    graph?: CorpusGraphExpect;
    quiz?: CorpusQuizExpect;
  };
}

export interface CorpusNodeExpect {
  /** Hand-verified floor of table names; must never regress even if the
   *  text oracle breaks too. */
  tableFloor?: string[];
  minTables?: number;
  noWarnings?: boolean;
  wideTable?: { name: string; propertyCount: number; keys: string[] };
  /** Hand-verified SUBSET of inferred relation ids, not the whole list: the
   *  reader may return more as the live repo grows. Asserted as a floor. */
  relationIds?: string[];
  absentForeignKey?: string;
  /** Stable PREFIX of the house-style warning, stopping before the table
   *  count the text embeds; matched with startsWith. */
  houseStyleWarning?: string;
  zodShape?: string;
  zodFieldsShape?: { name: string; contains: string };
  mirrorPairs?: string[];
  routes?: string[];
  routeCount?: number;
  routeContains?: string;
  ownerTable?: string;
  oneToOneRelation?: string;
  utilityShape?: { name: string; fields: string[] };
  unionShape?: { name: string; discriminator: string };
  enumShape?: { name: string; members: number };
  shapeName?: string;
  /** Hand-verified component attributions for pinned call sites (M5b). */
  componentChains?: { file: string; line: number; components: string[] }[];
}

export interface CorpusDotnetExpect {
  contextName?: string;
  entityCount?: number;
  identityEntity?: string;
  notAnEntity?: string;
  relationCount?: number;
  navDup?: { dependent: string; principal: string; foreignKey: string };
  tableNames?: [entity: string, table: string][];
  identityMembers?: string[];
  identityKeyType?: string;
  compositeKey?: { entity: string; keys: string[] };
  singleKey?: { entity: string; keys: string[] };
  facets?: {
    entity: string;
    maxLengthProp: { name: string; maxLength: number };
    nullableProp: string;
    collectionProp: { name: string; baseType: string };
    precisionProp: { entity: string; name: string; precision: [number, number] };
  };
  relation?: {
    dependent: string;
    principal: string;
    foreignKey: string;
    principalNavigation: string;
    dependentNavigation: string;
  };
  optionalRelation?: { dependent: string; principal: string; deleteBehavior: string };
  shadowEntity?: { name: string; namespace: string; fileContains: string };
  /** `count` is a hand-verified floor over a live repo, not an exact count:
   *  the reader may find more cascades as the repo grows. */
  cascade?: { count: number; behavior: string };
}

export interface CorpusStructureExpect {
  contextFile: string;
  contextType: string;
  namespace: string;
  domainUsing: string;
  contextBase: string;
  dbSetCount: number;
  dbSetContains: string;
  entityFile: string;
  entityType: string;
  requiredProp: { name: string; type: string; attributes: string[]; attrArgs: string[] };
  nullableValueProp: { name: string; type: string };
  nullableRefProp: { name: string; type: string };
  collectionProp: { name: string; type: string; initializer: string };
  nullForgivingProps: { name: string; type: string }[];
  constantsFile: string;
}

export interface CorpusFluentExpect {
  contextFile?: string;
  contextType?: string;
  minRelationChains?: number;
  relChain?: { entity: string; hasOne: string[]; withMany: string[]; foreignKey: string[] };
  compositeKey?: { entity: string; members: string[] };
  minIndexes?: number;
  uniqueIndex?: { entity: string; members: string[] };
  onDelete?: { count: number; behavior: string };
}

export interface CorpusGraphExpect {
  hub: { entity: string; degree: number };
  path: { from: string; to: string; via: string[] };
  unreachable: string;
  orphans: string[];
}

export interface CorpusQuizExpect {
  minQuestions: number;
  generatorCount: number;
  namespacedEntity: { raw: string; normalized: string };
  aliasEntity: { name: string; spellings: string[]; nonMatch: string };
  plurals: [singular: string, plural: string][];
}

const corpusConfigPath = resolve(here, "corpus.local.json");

const corpusConfig: Partial<Record<CorpusKey, CorpusRepo>> | null = existsSync(corpusConfigPath)
  ? (JSON.parse(readFileSync(corpusConfigPath, "utf8")) as Partial<Record<CorpusKey, CorpusRepo>>)
  : null;

/**
 * The corpus entry for a repo, or null when it cannot be used: no local
 * config, no entry, repo not on disk, or PSQ_NO_CORPUS=1 (which forces the
 * hermetic path so the skip behavior itself can be exercised on a machine
 * that does have the repos).
 */
export function corpusRepo(key: CorpusKey): CorpusRepo | null {
  if (process.env["PSQ_NO_CORPUS"] === "1") return null;
  const repo = corpusConfig?.[key];
  if (!repo || !existsSync(repo.path)) return null;
  return repo;
}

/** Absolute path of a corpus repo's pinned DDL file. */
export function corpusDdl(repo: CorpusRepo): string {
  if (!repo.ddl) throw new Error(`corpus repo at ${repo.path} pins no DDL file`);
  return resolve(repo.path, repo.ddl);
}

// Assumes the SQLite-ish DDL subset the corpus actually uses: plain
// `CREATE [TEMP[ORARY]] TABLE [IF NOT EXISTS] name`. Known misses, none of
// which occur in the corpus today:
//   - `CREATE VIRTUAL TABLE fts USING fts5(...)` -> no match
//   - `CREATE TABLE main.foo`                    -> captures `main`
//   - `CREATE TABLE "my table"`                  -> captures `my`
//   - non-ASCII identifiers truncate at the first non-`\w` character
//   - a real declaration sharing a line with `//`, `/*` or `--` anywhere
//     earlier on the line is skipped (`/* v2 */ CREATE TABLE foo`, but
//     equally `count--; CREATE TABLE foo`) -> no match
//   - a real declaration on a line whose first non-space character is `*`
//     (a JSDoc continuation line) is skipped -> no match
//   - a `CREATE TABLE` alone on an unmarked line inside a multi-line
//     `/* ... */` block is captured as a real table -> ghost match
//
// How each miss surfaces at the corpus assertion (a `toEqual` against the
// extractor's names, packages/extract/test/node.test.ts): a wrong captured
// name (bullets 2-4) or a skipped declaration (bullets 5-6) reddens it
// outright. The virtual-table miss (bullet 1) is the one that can pass
// quietly: the extractor's own gate is the literal words `CREATE TABLE`,
// so both sides omit the table and the lists agree. The ghost match
// (bullet 7) reddens too, but misattributes the failure — the diff reads
// as "psq missed a table" and sends the reader into the extractor, when
// the invented name came from this oracle. None of this is a reason to
// "fix" the regex; update the corpus pin or this catalogue instead.
//
// Every bullet above is pinned by exactly one characterization test in
// oracle.test.ts, and every such test names its bullet by ordinal — 1:1,
// no orphan in either direction. Update a bullet and its test together.
//
// This file's own prose contains `CREATE TABLE` tokens (the bullets above,
// plus one unsuppressed token in an error message below that matches nothing
// only because a backtick follows `TABLE` directly — an accident, not a
// guarantee). Never point the oracle at this file.
const CREATE_TABLE_NAME =
  /\bCREATE\s+(?:TEMP(?:ORARY)?\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"\[]?(\w+)[`"\]]?/gi;

/** Table names a human would find by reading the file, sorted. The independent
 *  half of the corpus assertion: the extractor runs the DDL through SQLite,
 *  this just reads the text. */
export function tablesInDdlText(text: string): string[] {
  const names = new Set<string>();
  for (const match of text.matchAll(CREATE_TABLE_NAME)) {
    // A comment marker earlier on the same line means the match is commented
    // out, not a declaration: SQL `--`, TS `//` or `/*`, or a JSDoc
    // continuation line whose first non-whitespace character is `*`. Only the
    // slice from the previous newline is inspected, so a `count--;` line
    // elsewhere in the file cannot suppress a real declaration. Deliberate
    // limit: a CREATE TABLE on its own line inside a multi-line block comment
    // with no leading `*` still slips through; a full comment-state machine
    // is not worth it for these pinned files.
    const lineStart = text.lastIndexOf("\n", match.index) + 1;
    const before = text.slice(lineStart, match.index);
    if (before.includes("--") || before.includes("//") || before.includes("/*")) continue;
    if (/^\s*\*/.test(before)) continue;
    names.add(match[1]!);
  }
  return [...names].sort();
}

/** Throws when the file is missing or declares nothing, so a moved schema
 *  fails loudly instead of comparing [] to []. */
export function tablesDeclaredIn(path: string): string[] {
  if (!existsSync(path)) throw new Error(`no DDL file at ${path}`);
  const tables = tablesInDdlText(readFileSync(path, "utf8"));
  if (tables.length === 0) throw new Error(`${path} declares no CREATE TABLE`);
  return tables;
}
