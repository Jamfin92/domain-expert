import { describe, it, expect } from "vitest";
import { extract, extractDotnet } from "@psq/extract";
import { EntityGraph, type Route } from "@psq/schema";
import { invariants } from "@psq/graph";
import { MINI_MINIMAL_API } from "./fixtures.js";

/**
 * Hand-derived ground truth for `test/fixtures/mini-minimal-api`, written
 * before running the minimal-API reader. Every expected route carries
 * `method`, `path`, `file`, `line`, `source`, and `handler`.
 */
const EXPECTED_ROUTES: Route[] = [
  {
    method: "GET",
    path: "/ext-root",
    file: "server/Endpoints/Extensions.cs",
    line: 7,
    source: "inferred",
    handler: {
      type: "ItemHandlers",
      method: "List",
      file: "server/Endpoints/ItemHandlers.cs",
      line: 5,
    },
  },
  {
    method: "GET",
    path: "/ext-bare",
    file: "server/Endpoints/Extensions.cs",
    line: 8,
    source: "inferred",
    handler: {
      type: "RootExtensions",
      method: "BareHandler",
      file: "server/Endpoints/Extensions.cs",
      line: 12,
    },
  },
  {
    method: "GET",
    path: "/api/ext-grouped/{id:int}",
    file: "server/Endpoints/Extensions.cs",
    line: 19,
    source: "inferred",
  },
  {
    method: "POST",
    path: "/api/sub/create",
    file: "server/Endpoints/Extensions.cs",
    line: 21,
    source: "inferred",
  },
  {
    method: "GET",
    path: "/health",
    file: "server/Program.cs",
    line: 7,
    source: "declared",
  },
  {
    method: "POST",
    path: "/items",
    file: "server/Program.cs",
    line: 8,
    source: "declared",
  },
  {
    method: "PUT",
    path: "/items/{id:int}",
    file: "server/Program.cs",
    line: 12,
    source: "declared",
    handler: {
      type: "ItemHandlers",
      method: "GetById",
      file: "server/Endpoints/ItemHandlers.cs",
      line: 6,
    },
  },
  {
    method: "DELETE",
    path: "/items/{id:int}",
    file: "server/Program.cs",
    line: 13,
    source: "declared",
  },
  {
    method: "PATCH",
    path: "/items/{id:int}/name",
    file: "server/Program.cs",
    line: 14,
    source: "declared",
  },
  {
    method: "GET",
    path: "/overloaded",
    file: "server/Program.cs",
    line: 20,
    source: "declared",
  },
  {
    method: "GET",
    path: "/probe",
    file: "server/Program.cs",
    line: 23,
    source: "declared",
  },
  {
    method: "HEAD",
    path: "/probe",
    file: "server/Program.cs",
    line: 23,
    source: "declared",
  },
  {
    method: "GET",
    path: "/api/items",
    file: "server/Program.cs",
    line: 29,
    source: "declared",
  },
  {
    method: "POST",
    path: "/api/items",
    file: "server/Program.cs",
    line: 30,
    source: "declared",
  },
  {
    method: "GET",
    path: "/v1/tags",
    file: "server/Program.cs",
    line: 34,
    source: "declared",
  },
  {
    method: "GET",
    path: "/api/v2/items/{id:int}",
    file: "server/Program.cs",
    line: 37,
    source: "declared",
  },
  {
    method: "DELETE",
    path: "/chained/old/{id}",
    file: "server/Program.cs",
    line: 39,
    source: "declared",
  },
];

const EXPECTED_ROUTE_WARNINGS: Array<[file: string, line: number, code: string, about: string]> = [
  ["server/Endpoints/UndecidedEndpoints.cs", 9, "route-minimal-api", "MapGet"],
  ["server/Endpoints/UndecidedEndpoints.cs", 16, "route-minimal-api", "MapGet"],
  ["server/Endpoints/UndecidedEndpoints.cs", 21, "route-minimal-api", "MapGet"],
  ["server/Endpoints/UndecidedEndpoints.cs", 26, "route-minimal-api", "MapGet"],
  ["server/Endpoints/UndecidedEndpoints.cs", 31, "route-minimal-api", "MapGet"],
  ["server/Endpoints/UndecidedEndpoints.cs", 36, "route-minimal-api", "MapGet"],
  ["server/Endpoints/UndecidedEndpoints.cs", 44, "route-minimal-api", "MapGet"],
  ["server/Endpoints/UndecidedEndpoints.cs", 51, "route-minimal-api", "MapGet"],
  ["server/Program.cs", 25, "route-minimal-api", "MapMethods"],
  ["server/Program.cs", 31, "route-minimal-api", "MapGet"],
  ["server/Program.cs", 47, "route-template-not-literal", "MapGet"],
  ["server/Program.cs", 55, "route-minimal-api", "MapGet"],
  ["server/Program.cs", 57, "route-minimal-api", "MapGet"],
  ["server/Program.cs", 59, "route-minimal-api", "MapGet"],
  ["server/Program.cs", 63, "route-minimal-api", "MapGet"],
  ["server/Program.cs", 74, "route-minimal-api", "MapGet"],
];

describe("mini ASP.NET minimal-API fixture", () => {
  const dn = extractDotnet(MINI_MINIMAL_API);
  const full = extract(MINI_MINIMAL_API);

  it("extracts exactly the hand-derived routes with exact source and handler", () => {
    expect(dn.routes).toEqual(EXPECTED_ROUTES);
    expect(full.routes).toEqual(EXPECTED_ROUTES);
  });

  it("emits no route for any undecided, non-literal, commented or string-literal registration", () => {
    const keys = dn.routes.map((r) => `${r.method} ${r.path} @ ${r.file}:${r.line}`);
    const expectedKeys = EXPECTED_ROUTES.map((r) => `${r.method} ${r.path} @ ${r.file}:${r.line}`);
    expect(keys).toEqual(expectedKeys);
  });

  it("emits one warning for every undecided or non-literal registration, and stays silent on comments/strings", () => {
    const got = dn.warningRecords
      .filter((w) => w.code === "route-minimal-api" || w.code === "route-template-not-literal")
      .map((w) => [w.file, w.line, w.code, w.about] as [string, number, string, string])
      .sort((a, b) => a[0].localeCompare(b[0]) || a[1] - b[1] || a[2].localeCompare(b[2]));
    const expected = [...EXPECTED_ROUTE_WARNINGS].sort(
      (a, b) => a[0].localeCompare(b[0]) || a[1] - b[1] || a[2].localeCompare(b[2]),
    );
    expect(got).toEqual(expected);
  });

  it("records both ASP.NET route readers on the DbContext-backed dotnet coverage facet", () => {
    expect(dn.contextName).toBe("AppDbContext");
    expect(dn.entities.map((e) => e.name)).toEqual(["Item", "Tag"]);
    expect(dn.coverage.routes.readers).toEqual(["aspnet-routes", "aspnet-minimal-routes"]);
    expect(full.coverage.routes.readers).toEqual([
      "aspnet-routes",
      "aspnet-minimal-routes",
      "express-routes",
    ]);
  });

  it("links client fetch calls end to end through extract()", () => {
    expect(full.provider).toBe("fullstack");
    const matched = full.clientCalls.map((c) => [c.method, c.path, c.matches, c.matchSource]);
    expect(matched).toEqual([
      ["GET", "/api/items", "GET /api/items", "inferred"],
      ["POST", "/api/items", "POST /api/items", "inferred"],
      ["GET", "/api/v2/items/*", "GET /api/v2/items/{id:int}", "inferred"],
      ["GET", "/ext-root", "GET /ext-root", "inferred"],
    ]);
  });

  it("produces a graph the schema and invariants accept", () => {
    expect(() => EntityGraph.parse(dn)).not.toThrow();
    expect(() => EntityGraph.parse(full)).not.toThrow();
    expect(invariants(dn)).toEqual([]);
    expect(invariants(full)).toEqual([]);
  });
});
