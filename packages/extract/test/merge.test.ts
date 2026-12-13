import { describe, it, expect } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Component, ClientCall, Entity, EntityGraph, Route, Shape } from "@psq/schema";
import { mergeGraphs, nodeRootFor } from "../src/merge.js";
import { mergeFacet } from "../src/coverage.js";
import { extract } from "../src/detect.js";
import { MINI_FULLSTACK_CSHARP } from "../../../test/fixtures.js";

// Imported directly rather than through `../src/index.js`: `merge` is an
// internal of `extract()`, and widening the package's public surface for a
// test would make it one. `dotnet.test.ts:2` does the same.

function graph(over: Partial<EntityGraph>): EntityGraph {
  return {
    kind: "entity",
    repo: "/repo",
    provider: "efcore",
    contextName: null,
    entities: [],
    relations: [],
    shapes: [],
    routes: [],
    clientCalls: [],
    components: [],
    entityRefs: [],
    warnings: [],
    ...over,
  };
}

function entity(name: string, file: string): Entity {
  return {
    name, namespace: null, file, tableName: name, dbSetName: null,
    keys: ["Id"],
    properties: [{
      name: "Id", type: "int", baseType: "int", nullable: false,
      isPrimaryKey: true, isForeignKey: false, isNavigation: false,
      isCollection: false, column: "Id",
    }],
    indexes: [], isFramework: false,
  };
}

function shape(name: string, file: string, mirrors: string | null = null): Shape {
  return {
    name, file, module: null, kind: "interface",
    fields: [{ name: "id", type: "number", baseType: "number", optional: false, isCollection: false }],
    members: [], discriminator: null, mirrors, mirrorSource: mirrors === null ? null : "inferred",
  };
}

function component(name: string, file: string): Component {
  return { key: `${file}#${name}`, name, file, line: 1, source: "inferred" };
}

function call(file: string, components: string[]): ClientCall {
  return {
    method: "GET", path: "/api/x", file, line: 3,
    enclosing: null, matches: null, matchSource: null,
    components, componentsSource: components.length > 0 ? "declared" : null,
  };
}

const NO_SCHEMA =
  "No CREATE TABLE statement was found, so this repo has shapes but no schema. " +
  "psq reads a schema from raw DDL only; an ORM-defined schema is not read.";

describe("mergeGraphs: re-prefixing node-side paths", () => {
  const node = graph({
    provider: "sqlite-ddl",
    entities: [entity("audit", "db/schema.sql")],
    shapes: [shape("Widget", "src/types.ts")],
    routes: [{ method: "GET", path: "/api/x", file: "src/server.ts", line: 2, source: "declared" }],
    components: [component("Panel", "src/Panel.tsx")],
    clientCalls: [call("src/api.ts", ["src/Panel.tsx#Panel"])],
  });

  const merged = mergeGraphs(graph({ contextName: "Ctx" }), node, "client");

  it("moves every path-bearing field into the merge root", () => {
    // The exhaustive list. Miss one and a DefKey stops resolving, which is
    // silent: the graph still validates and the counts still match.
    expect(merged.entities.map((e) => e.file)).toEqual(["client/db/schema.sql"]);
    expect(merged.shapes.map((s) => s.file)).toEqual(["client/src/types.ts"]);
    expect(merged.routes.map((r) => r.file)).toEqual(["client/src/server.ts"]);
    expect(merged.clientCalls.map((c) => c.file)).toEqual(["client/src/api.ts"]);
    expect(merged.components.map((c) => c.file)).toEqual(["client/src/Panel.tsx"]);
    // The key embeds the path, so it moves too — separately from `file`.
    expect(merged.components.map((c) => c.key)).toEqual([
      "client/src/Panel.tsx#Panel",
    ]);
    expect(merged.clientCalls[0]!.components).toEqual([
      "client/src/Panel.tsx#Panel",
    ]);
  });

  it("leaves every ClientCall.components DefKey resolvable", () => {
    // The failure this catches: prefixing `Component.key` but not the strings
    // inside `ClientCall.components` (or the reverse). Both lists still look
    // right on their own; only the join between them breaks.
    const keys = new Set(merged.components.map((c) => c.key));
    for (const c of merged.clientCalls) {
      for (const k of c.components) expect(keys.has(k)).toBe(true);
    }
    expect(merged.clientCalls.flatMap((c) => c.components).length).toBeGreaterThan(0);
  });

  it("is a no-op on paths when the two roots are the same directory", () => {
    const same = mergeGraphs(graph({}), node, "");
    expect(same.components.map((c) => c.key)).toEqual(["src/Panel.tsx#Panel"]);
    expect(same.clientCalls[0]!.components).toEqual(["src/Panel.tsx#Panel"]);
  });

  it("does not mutate either input", () => {
    expect(node.components[0]!.key).toBe("src/Panel.tsx#Panel");
    expect(node.clientCalls[0]!.components).toEqual(["src/Panel.tsx#Panel"]);
    expect(node.shapes[0]!.file).toBe("src/types.ts");
  });

  it("takes provider, repo and contextName from the merge, not the node side", () => {
    expect(merged.provider).toBe("fullstack");
    expect(merged.contextName).toBe("Ctx");
    expect(merged.repo).toBe("/repo");
  });
});

describe("mergeGraphs: nested file-bearing fields are re-prefixed too", () => {
  const site = { type: "A", method: "M", file: "src/a.ts", line: 3 };
  const ref = {
    entity: "Widget", file: "src/a.ts", line: 2, type: "A", method: "M",
    via: "entityName" as const,
    source: "inferred" as const,
  };
  const node = graph({
    provider: "sqlite-ddl",
    routes: [
      {
        method: "GET", path: "/api/x", file: "src/server.ts", line: 2, source: "declared",
        handler: { type: "h", method: "<inline>", file: "src/handlers/h.ts", line: 7 },
      },
      { method: "GET", path: "/api/y", file: "src/server.ts", line: 3, source: "declared" },
    ],
    entityRefs: [ref],
    calls: [{ from: site, to: { ...site, method: "N", file: "src/b.ts", line: 9 }, line: 4, source: "declared" }],
    unresolvedCalls: [{ ...site, count: 2 }],
  });
  const merged = mergeGraphs(graph({}), node, "client");

  it("Route.handler.file moves with Route.file", () => {
    expect(merged.routes[0]!.handler).toEqual({
      type: "h", method: "<inline>", file: "client/src/handlers/h.ts", line: 7,
    });
  });

  it("a route with no handler stays without one", () => {
    expect("handler" in merged.routes[1]!).toBe(false);
  });

  it("node-side entityRefs, calls and unresolvedCalls are kept, in the merge root", () => {
    expect(merged.entityRefs.map((r) => r.file)).toEqual(["client/src/a.ts"]);
    expect(merged.calls!.map((c) => [c.from.file, c.to.file])).toEqual([
      ["client/src/a.ts", "client/src/b.ts"],
    ]);
    expect(merged.unresolvedCalls!.map((u) => u.file)).toEqual(["client/src/a.ts"]);
  });

  it("does not mutate the node graph's nested objects", () => {
    expect(node.routes[0]!.handler!.file).toBe("src/handlers/h.ts");
    expect(node.calls![0]!.from.file).toBe("src/a.ts");
  });
});

describe("mergeGraphs: shapes are concatenated, never deduped by name", () => {
  // The two readers sort with DIFFERENT comparators (node is name-then-file,
  // dotnet is name only), so a plain concat is not sorted.
  const dotnet = graph({
    shapes: [shape("CustomerDto", "Dtos/Customer.cs"), shape("OrderDto", "Dtos/Order.cs")],
  });
  const node = graph({
    provider: "sqlite-ddl",
    shapes: [shape("CustomerDto", "types/customer.ts"), shape("Banner", "types/banner.ts")],
  });
  const merged = mergeGraphs(dotnet, node, "web");

  it("keeps every twin, with the EXACT duplicate-name count", () => {
    // Asserted as an exact number on purpose: a merge that deduped by name
    // would leave three shapes and one CustomerDto, and a "at least 3 shapes"
    // check would pass anyway.
    expect(merged.shapes).toHaveLength(4);
    const byName = new Map<string, number>();
    for (const s of merged.shapes) byName.set(s.name, (byName.get(s.name) ?? 0) + 1);
    expect(byName.get("CustomerDto")).toBe(2);
    expect([...byName.values()].filter((n) => n > 1)).toEqual([2]);
  });

  it("keys the twins apart by file, which is unique", () => {
    const keys = merged.shapes.map((s) => `${s.file}#${s.name}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toContain("Dtos/Customer.cs#CustomerDto");
    expect(keys).toContain("web/types/customer.ts#CustomerDto");
  });

  it("re-sorts by name then file across both sides", () => {
    expect(merged.shapes.map((s) => `${s.name}@${s.file}`)).toEqual([
      "Banner@web/types/banner.ts",
      "CustomerDto@Dtos/Customer.cs",
      "CustomerDto@web/types/customer.ts",
      "OrderDto@Dtos/Order.cs",
    ]);
  });
});

describe("mergeGraphs: warnings", () => {
  it("rewrites the node reader's schema warning when the merge has a schema", () => {
    // The false fact this exists to stop: on EVERY full-stack repo the node
    // side has no DDL and some shapes, so this warning always fires — and
    // `psq graph` prints it beside eight entities it does have.
    const merged = mergeGraphs(
      graph({ entities: [entity("Product", "Models/Product.cs")] }),
      graph({ provider: "sqlite-ddl", shapes: [shape("W", "t.ts")], warnings: [NO_SCHEMA] }),
      "client",
    );
    expect(merged.warnings.some((w) => w === NO_SCHEMA)).toBe(false);
    expect(merged.warnings[0]).toMatch(/schema comes from the \.NET entity model instead/);
  });

  it("leaves it verbatim when the merged graph really has no schema", () => {
    // Rewriting unconditionally would state the opposite wrong fact.
    const merged = mergeGraphs(
      graph({}),
      graph({ provider: "sqlite-ddl", shapes: [shape("W", "t.ts")], warnings: [NO_SCHEMA] }),
      "client",
    );
    expect(merged.warnings).toContain(NO_SCHEMA);
  });

  it("warns when BOTH stacks contribute entities", () => {
    // Unreachable from any fixture and from any repo psq has been pointed at,
    // reachable from literals. `invariants()` cannot see this: it catches a
    // name COLLISION, and `Customer` beside `customers` does not collide.
    const merged = mergeGraphs(
      graph({ entities: [entity("Customer", "Models/Customer.cs")] }),
      graph({ provider: "sqlite-ddl", entities: [entity("customers", "db/schema.sql")] }),
      "api",
    );
    expect(merged.warnings.filter((w) => /both stacks contributed entities/.test(w))).toEqual([
      "both stacks contributed entities (1 from the .NET side, 1 from raw DDL); this graph " +
        "holds two entity languages at once, so any fact that reads a property type without " +
        "knowing which side it came from is unreliable here.",
    ]);
  });

  it("stays silent about two entity languages when only one side has entities", () => {
    const merged = mergeGraphs(
      graph({ entities: [entity("Customer", "Models/Customer.cs")] }),
      graph({ provider: "sqlite-ddl" }),
      "web",
    );
    expect(merged.warnings.some((w) => /both stacks contributed/.test(w))).toBe(false);
  });

  it("says ONCE that TS shapes were never paired against the .NET model", () => {
    // `mirrors` is frozen inside each reader against that run's own entities.
    // A TS shape's `mirrors: null` therefore means "not computed", and nothing
    // in the graph distinguishes that from "no mirror".
    const merged = mergeGraphs(
      graph({ entities: [entity("Product", "Models/Product.cs")] }),
      graph({
        provider: "sqlite-ddl",
        shapes: [shape("A", "a.ts"), shape("B", "b.ts"), shape("C", "c.ts", "Something")],
      }),
      "client",
    );
    const unpaired = merged.warnings.filter((w) => /were not paired against/.test(w));
    expect(unpaired).toHaveLength(1);
    expect(unpaired[0]).toMatch(/^2 shapes from the TypeScript side/);
  });

  it("keeps both readers' own warnings, in a fixed order", () => {
    const merged = mergeGraphs(
      graph({ warnings: ["dotnet said this"] }),
      graph({ provider: "sqlite-ddl", warnings: ["node said this"] }),
      "client",
      ["root selection said this"],
    );
    expect(merged.warnings).toEqual([
      "dotnet said this",
      "node said this",
      "root selection said this",
    ]);
  });

  it("string-only inputs (hand-built): no records, and strings exactly as before records existed", () => {
    // P2b mixed-input rule: records only when BOTH inputs carry them. A
    // string-only node warning is NOT re-prefixed (that needs its record's file).
    const merged = mergeGraphs(
      graph({ entities: [entity("Product", "Models/Product.cs")], warnings: ["Models/X.cs:3: dotnet said this"] }),
      graph({ provider: "sqlite-ddl", shapes: [shape("W", "t.ts")], warnings: ["src/x.ts:12: node said this", NO_SCHEMA] }),
      "client",
      ["root selection said this"],
    );
    expect(merged.warningRecords).toBeUndefined();
    expect(merged.warnings).toEqual([
      "Models/X.cs:3: dotnet said this",
      "src/x.ts:12: node said this",
      "No CREATE TABLE statement was found on the TypeScript side; this graph's schema " +
        "comes from the .NET entity model instead. psq reads a TypeScript schema from raw " +
        "DDL only; an ORM-defined schema is not read.",
      "root selection said this",
      "1 shape from the TypeScript side was not paired against the .NET entity model; psq pairs " +
        'shapes within a stack only, so mirrors:null on a TS shape means "not computed", not "no mirror".',
    ]);
  });

  it("record inputs: records rebased into merge coordinates, strings derived from them", () => {
    const rec = (code: "cs-unbalanced-body" | "shape-unresolved" | "no-schema" | "ref-key-collision",
      text: string, file: string | null, line: number | null, about: string | null = null) =>
      ({ code, text, file, line, about });
    const merged = mergeGraphs(
      graph({
        entities: [entity("Product", "Models/Product.cs")],
        warnings: ["Models/X.cs:3: unbalanced body for type X"],
        warningRecords: [rec("cs-unbalanced-body", "Models/X.cs:3: unbalanced body for type X", "Models/X.cs", 3, "X")],
      }),
      graph({
        provider: "sqlite-ddl",
        shapes: [shape("W", "t.ts", "Something")],
        warnings: ["src/x.ts:12: could not resolve a declaration (boom)", NO_SCHEMA, 'src/k.ts: definitions at line 1 and line 2 both produce the key "src/k.ts#K"; keeping the first'],
        warningRecords: [
          rec("shape-unresolved", "src/x.ts:12: could not resolve a declaration (boom)", "src/x.ts", 12),
          rec("no-schema", NO_SCHEMA, null, null),
          rec("ref-key-collision", 'src/k.ts: definitions at line 1 and line 2 both produce the key "src/k.ts#K"; keeping the first', "src/k.ts", null, "src/k.ts#K"),
        ],
      }),
      "client",
      [{ code: "node-root-ambiguous", file: null, line: null, about: null, text: "root said this" }],
    );
    expect(merged.warningRecords).toEqual([
      rec("cs-unbalanced-body", "Models/X.cs:3: unbalanced body for type X", "Models/X.cs", 3, "X"),
      rec("shape-unresolved", "client/src/x.ts:12: could not resolve a declaration (boom)", "client/src/x.ts", 12),
      rec("no-schema",
        "No CREATE TABLE statement was found on the TypeScript side; this graph's schema " +
          "comes from the .NET entity model instead. psq reads a TypeScript schema from raw " +
          "DDL only; an ORM-defined schema is not read.", null, null),
      // The body's own embedded path stays in node coordinates (documented remainder).
      rec("ref-key-collision", 'client/src/k.ts: definitions at line 1 and line 2 both produce the key "src/k.ts#K"; keeping the first', "client/src/k.ts", null, "client/src/k.ts#K"),
      { code: "node-root-ambiguous", file: null, line: null, about: null, text: "root said this" },
    ]);
    expect(merged.warnings).toEqual(merged.warningRecords!.map((r) => r.text));
  });

  it("both inputs carry records but a root warning is a plain string: falls back to strings, keeps it", () => {
    // P2b mixed-input rule, second half: records need EVERY root warning as a
    // record. A string root warning has no code, so no records are emitted and
    // the string survives verbatim rather than being dropped.
    const r = (text: string, file: string | null) =>
      ({ code: "shape-unresolved" as const, file, line: null, about: null, text });
    const merged = mergeGraphs(
      graph({ warnings: ["dotnet said this"], warningRecords: [r("dotnet said this", null)] }),
      graph({ provider: "sqlite-ddl", warnings: ["src/x.ts: node said this"], warningRecords: [r("src/x.ts: node said this", "src/x.ts")] }),
      "client",
      ["root selection said this"],
    );
    expect(merged.warningRecords).toBeUndefined();
    expect(merged.warnings).toEqual(["dotnet said this", "src/x.ts: node said this", "root selection said this"]);
  });

  it("a real fullstack extraction carries records, one per warning (mini-fullstack-csharp)", () => {
    // tsc cannot see a merge that forgets records (the (R,R)->R overload sits
    // over a (G,G)->G implementation), so this is the gate for that path.
    const g = extract(MINI_FULLSTACK_CSHARP);
    expect(g.provider).toBe("fullstack");
    expect(g.warningRecords).toBeDefined();
    expect(g.warningRecords.length).toBe(g.warnings.length);
    expect(g.warningRecords.length).toBeGreaterThan(0);
    expect(g.warningRecords.map((r) => r.text)).toEqual(g.warnings);
  });
});

describe("nodeRootFor", () => {
  const roots: string[] = [];
  function tmp(dirs: string[], rootConfig = false): string {
    const root = mkdtempSync(join(tmpdir(), "psq-merge-"));
    roots.push(root);
    if (rootConfig) writeFileSync(join(root, "tsconfig.json"), "{}");
    for (const d of dirs) {
      mkdirSync(join(root, d), { recursive: true });
      writeFileSync(join(root, d, "tsconfig.json"), "{}");
    }
    return root;
  }
  function cleanup(): void {
    for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
  }

  it("prefers the root's own tsconfig over anything below it", () => {
    const root = tmp(["client"], true);
    expect(nodeRootFor(root)).toEqual({ root, warnings: [], records: [] });
    cleanup();
  });

  it("descends to the single candidate, silently — nothing was lost", () => {
    const root = tmp(["client"]);
    expect(nodeRootFor(root)).toEqual({ root: join(root, "client"), warnings: [], records: [] });
    cleanup();
  });

  it("refuses to choose between candidates, and says which they were", () => {
    // Rule 3. A guess here silently changes which half of the repo resolves.
    const root = tmp(["admin", "client"]);
    const picked = nodeRootFor(root);
    expect(picked.root).toBe(root);
    expect(picked.warnings).toEqual([
      "no tsconfig.json at the repo root and 2 candidates below it (admin/, client/); " +
        "read the TypeScript side from the root with default compiler options, so " +
        "client-call attribution may be incomplete.",
    ]);
    expect(picked.records).toEqual([
      { code: "node-root-ambiguous", file: null, line: null, about: null, text: picked.warnings[0] },
    ]);
    cleanup();
  });

  it("stays silent with no candidate at all", () => {
    // A tsconfig-less Node repo reads correctly from its root today; warning
    // would make every one of them noisy for nothing.
    const root = tmp([]);
    mkdirSync(join(root, "src"));
    expect(nodeRootFor(root)).toEqual({ root, warnings: [], records: [] });
    cleanup();
  });

  it("ignores a tsconfig inside a directory that never holds repo source", () => {
    const root = tmp(["node_modules/pkg", "client"]);
    expect(nodeRootFor(root).root).toBe(join(root, "client"));
    cleanup();
  });
});

describe("G20: mergeGraphs carries entityRefs through from the .NET side", () => {
  const ref = {
    entity: "Student",
    file: "Controllers/StudentsController.cs",
    line: 16,
    type: "StudentsController",
    method: "Create",
    via: "entityName" as const,
    source: "inferred" as const,
  };

  it("the merged graph holds the .NET side's refs, unmodified", () => {
    const merged = mergeGraphs(
      graph({ contextName: "Ctx", entityRefs: [ref] }),
      graph({ provider: "sqlite-ddl" }),
      "client",
    );
    expect(merged.entityRefs).toEqual([ref]);
  });

  it("and `[]` when the .NET side has none, rather than dropping the field", () => {
    // CHARACTERIZATION, not a control — the label this carried until review
    // round 1 was wrong, and the comment contradicted itself one line later.
    // Under M20 (`entityRefs: []` in the merge literal) this case stays
    // GREEN, because a hardcoded `[]` satisfies it exactly as well. The gate
    // on M20 is the case above; this one only pins that an empty .NET side
    // does not become undefined.
    const merged = mergeGraphs(graph({}), graph({ provider: "sqlite-ddl" }), "client");
    expect(merged.entityRefs).toEqual([]);
  });

  // CHARACTERIZATION, not a gate. Re-prefixing a ref's file is code that
  // would have to be ADDED — `mergeGraphs` re-prefixes the TypeScript side
  // only, and an `EntityRef.file` is already a path in the .NET root, which IS
  // the merge root. That is the mutant class rev 1's G9 was corrected for: a
  // mutant that has to add code gates no decision the implementation makes.
  // Kept because it documents why `entityRefs` is absent from the re-prefix
  // list above, where every other path-bearing field appears.
  it("does not re-prefix a ref's file, because the .NET root is the merge root", () => {
    const merged = mergeGraphs(
      graph({ entityRefs: [ref] }),
      graph({ provider: "sqlite-ddl" }),
      "some/deep/client",
    );
    expect(merged.entityRefs[0]!.file).toBe("Controllers/StudentsController.cs");
  });
});

describe("mergeGraphs carries the C# call graph through from the .NET side", () => {
  const site = { type: "A", method: "M", file: "Services/A.cs", line: 3 };
  const call = { from: site, to: { ...site, method: "N", line: 9 }, line: 4, source: "declared" as const };
  const unresolved = { ...site, count: 2 };

  it("holds the .NET side's calls and unresolved counts, unmodified", () => {
    const merged = mergeGraphs(
      graph({ contextName: "Ctx", calls: [call], unresolvedCalls: [unresolved] }),
      graph({ provider: "sqlite-ddl" }),
      "client",
    );
    expect(merged.calls).toEqual([call]);
    expect(merged.unresolvedCalls).toEqual([unresolved]);
  });

  it("leaves the keys absent when the .NET side wrote none", () => {
    const merged = mergeGraphs(graph({}), graph({ provider: "sqlite-ddl" }), "client");
    expect("calls" in merged).toBe(false);
    expect("unresolvedCalls" in merged).toBe(false);
  });
});

describe("mergeGraphs: client calls are matched to .NET routes", () => {
  const route = (method: string, path: string): Route => ({
    method, path, file: "Controllers/XController.cs", line: 9, source: "attribute",
    handler: { type: "XController", method: "Get", file: "Controllers/XController.cs", line: 10 },
  });
  const apiCall = (method: string, path: string, matches: string | null = null): ClientCall => ({
    method, path, file: "src/api.ts", line: 3, enclosing: null, matches,
    matchSource: matches === null ? null : "inferred", components: [], componentsSource: null,
  });

  it("matches a TS call to a .NET route across {id:int}, casing and the root prefix", () => {
    const g = mergeGraphs(
      graph({ routes: [route("GET", "/api/Widgets/{id:int}"), route("POST", "/api/Widgets")] }),
      graph({
        provider: "sqlite-ddl",
        clientCalls: [apiCall("GET", "/api/widgets/*"), apiCall("POST", "/api/widgets"), apiCall("PUT", "/api/widgets")],
      }),
      "client",
    );
    expect(g.clientCalls.map((c) => c.matches)).toEqual([
      "GET /api/Widgets/{id:int}",
      "POST /api/Widgets",
      null,
    ]);
    // P2c-i VALUE pin: the merge-pass (`merge.ts:258`) match carries provenance.
    expect(g.clientCalls.map((c) => c.matchSource)).toEqual(["inferred", "inferred", null]);
  });

  it("never overrides a match the node reader already made", () => {
    const g = mergeGraphs(
      graph({ routes: [route("GET", "/api/x")] }),
      graph({ clientCalls: [apiCall("GET", "/api/x", "GET /api/x (express)")] }),
      "",
    );
    expect(g.clientCalls[0]!.matches).toBe("GET /api/x (express)");
  });

  it("leaves a call unmatched, with a warning naming both, when two routes fit", () => {
    const g = mergeGraphs(
      graph({ routes: [route("GET", "/a/{x}"), route("GET", "/a/{y:int}")] }),
      graph({ clientCalls: [apiCall("GET", "/a/*")] }),
      "",
    );
    expect(g.clientCalls[0]!.matches).toBeNull();
    expect(g.warnings.some((w) => /could match GET \/a\/\{x\} or GET \/a\/\{y:int\}/.test(w))).toBe(true);
  });

  it("carries the .NET routes through with their handlers, unmodified", () => {
    const r = route("GET", "/a");
    const g = mergeGraphs(graph({ routes: [r] }), graph({}), "client");
    expect(g.routes).toEqual([r]);
  });
});

describe("mergeFacet", () => {
  type F = Parameters<typeof mergeFacet>[0];
  const f = (status: F["status"], over: Partial<F> = {}): F => ({
    status,
    readers: status === "not-read" ? [] : [`r-${status}`],
    roots: status === "not-read" ? [] : ["."],
    filesRead: status === "not-read" ? 0 : 3,
    skipped: [],
    reason: status === "complete" ? null : `${status} reason`,
    ...over,
  });

  it.each([
    ["partial", "complete", "partial"],
    ["complete", "partial", "partial"],
    ["complete", "not-read", "complete"],
    ["not-read", "complete", "complete"],
    ["none-found", "not-read", "none-found"],
    ["none-found", "complete", "complete"],
    ["not-read", "not-read", "not-read"],
  ] as const)("%s + %s -> %s", (a, b, want) => {
    expect(mergeFacet(f(a), f(b)).status).toBe(want);
  });

  it("concatenates readers, roots and skips, sums filesRead, joins reasons", () => {
    const m = mergeFacet(
      f("partial", { readers: ["a"], roots: ["."], filesRead: 2, skipped: [{ why: "test-file", count: 1 }], reason: "one" }),
      f("none-found", { readers: ["b"], roots: ["client"], filesRead: 5, skipped: [{ why: "declaration", count: 2 }], reason: "two" }),
    );
    expect(m).toEqual({
      status: "partial",
      readers: ["a", "b"],
      roots: [".", "client"],
      filesRead: 7,
      skipped: [{ why: "test-file", count: 1 }, { why: "declaration", count: 2 }],
      reason: "one; two",
    });
  });

  it("on a merged complete, drops a none-found half's reason and keeps a complete half's", () => {
    expect(mergeFacet(f("complete"), f("none-found", { reason: "no CREATE TABLE" })).reason).toBeNull();
    expect(
      mergeFacet(f("complete", { reason: "only test-path DbContext classes found; elected T" }), f("none-found")).reason,
    ).toBe("only test-path DbContext classes found; elected T");
    // partial still carries every half that ran.
    expect(mergeFacet(f("partial", { reason: "p" }), f("none-found", { reason: "n" })).reason).toBe("p; n");
  });

  it("dedupes roots", () => {
    expect(mergeFacet(f("complete"), f("none-found")).roots).toEqual(["."]);
  });

  it("drops a not-read half's reason once the other half ran", () => {
    expect(mergeFacet(f("complete"), f("not-read")).reason).toBeNull();
    expect(mergeFacet(f("not-read", { reason: "x" }), f("not-read", { reason: "y" })).reason).toBe("x; y");
  });
});

describe("fullstack with the node root at the repo root", () => {
  it("records the shared root once", () => {
    const root = mkdtempSync(join(tmpdir(), "psq-merge-sameroot-"));
    try {
      writeFileSync(join(root, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true }, include: ["src"] }));
      mkdirSync(join(root, "src"), { recursive: true });
      writeFileSync(join(root, "src", "a.ts"), "export interface A { id: number }\n");
      writeFileSync(join(root, "Program.cs"), "namespace Api;\npublic class Program {}\n");
      const g = extract(root);
      expect(g.provider).toBe("fullstack");
      expect(g.coverage.routes.roots).toEqual(["."]);
      expect(g.coverage.routes.readers).toEqual(["aspnet-routes", "aspnet-minimal-routes", "express-routes"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("fullstack coverage at the referenced-projects site", () => {
  it("marks the node facets partial with an other-project skip, under the client root", () => {
    const root = mkdtempSync(join(tmpdir(), "psq-merge-refs-"));
    try {
      const w = (rel: string, body: string): void => {
        mkdirSync(join(root, rel, ".."), { recursive: true });
        writeFileSync(join(root, rel), body);
      };
      w("Api/Program.cs", "namespace Api;\npublic class Program {}\n");
      w("client/tsconfig.json", JSON.stringify({
        files: [],
        references: [{ path: "./tsconfig.app.json" }, { path: "./tsconfig.node.json" }],
      }));
      w("client/tsconfig.app.json", JSON.stringify({ compilerOptions: { strict: true }, include: ["src"] }));
      w("client/tsconfig.node.json", JSON.stringify({ compilerOptions: { strict: true }, include: ["vite.config.ts"] }));
      w("client/src/a.ts", "export interface A { id: number }\n");
      w("client/src/b.ts", "export interface B { id: number }\n");
      w("client/vite.config.ts", "export default {};\n");
      w("client/src/c.ts", "const t = 'x';\nexport const s = `CREATE TABLE ${t} (id int)`;\n");
      const g = extract(root);
      expect(g.provider).toBe("fullstack");
      // P2b F1: node warnings carry the node-root prefix, in the text AND the
      // record's file. The inner `tsconfig.app.json` stays node-relative.
      const sentence = "client/tsconfig.json: 2 referenced projects; reading only tsconfig.app.json";
      expect(g.warnings).toContain(sentence);
      expect(g.warningRecords.find((r) => r.code === "tsconfig-references-partial")).toEqual({
        code: "tsconfig-references-partial", file: "client/tsconfig.json", line: null, about: null, text: sentence,
      });
      const sub = g.warningRecords.find((r) => r.code === "ddl-substitution-literal");
      expect(sub).toEqual({
        code: "ddl-substitution-literal",
        file: "client/src/c.ts",
        line: 2,
        about: null,
        text: "client/src/c.ts:2: CREATE TABLE in a template literal with substitutions; not read",
      });
      expect(g.warnings).toEqual(g.warningRecords.map((r) => r.text));
      expect(g.coverage.clientCalls).toMatchObject({
        status: "partial",
        readers: ["client-calls"],
        roots: ["client"],
        skipped: [{ why: "other-project", count: 1 }],
        reason: sentence,
      });
      // A partial half makes the merged facet partial.
      expect(g.coverage.shapes.status).toBe("partial");
      // No DbContext, so the C# shapes half is not-read and adds no root.
      expect(g.coverage.shapes.roots).toEqual(["client"]);
      expect(g.coverage.routes.roots).toEqual([".", "client"]);
      // The C# half never reads TypeScript, so its facets are not partial.
      expect(g.coverage.calls.status).not.toBe("partial");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
