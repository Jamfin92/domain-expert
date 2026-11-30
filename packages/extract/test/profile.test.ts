import { describe, expect, it } from "vitest";
import { resolve } from "node:path";
import { extract } from "../src/index.js";
import {
  MINI_EFCORE,
  MINI_FULLSTACK_CSHARP,
  MINI_NODE,
  MINI_REACT,
} from "../../../test/fixtures.js";

const MINI_ASPNET_ROUTES = resolve(import.meta.dirname, "../../../test/fixtures/mini-aspnet-routes");

describe("detectServiceProfile (M1)", () => {
  it("detects C# + EF Core + DbContext database on mini-efcore", () => {
    const g = extract(MINI_EFCORE);
    expect(g.serviceProfile).toBeDefined();
    expect(g.serviceProfile!.languages.map((l) => l.name)).toContain("csharp");
    expect(g.serviceProfile!.frameworks.map((f) => f.name)).toContain("ef-core");
    expect(g.serviceProfile!.databases.some((d) => d.engine === "efcore")).toBe(true);
  });

  it("detects ASP.NET Core API on mini-aspnet-routes", () => {
    const g = extract(MINI_ASPNET_ROUTES);
    expect(g.serviceProfile!.frameworks.map((f) => f.name)).toContain("aspnet-core");
    expect(g.serviceProfile!.kinds.map((k) => k.kind)).toContain("api");
  });

  it("detects TypeScript + SQLite DDL + Express API on mini-node", () => {
    const g = extract(MINI_NODE);
    expect(g.serviceProfile!.languages.map((l) => l.name)).toContain("typescript");
    expect(g.serviceProfile!.kinds.map((k) => k.kind)).toContain("api");
    expect(g.serviceProfile!.databases.some((d) => d.engine === "sqlite")).toBe(true);
  });

  it("detects React web frontend on mini-react", () => {
    const g = extract(MINI_REACT);
    expect(g.serviceProfile!.frameworks.map((f) => f.name)).toContain("react");
    expect(g.serviceProfile!.kinds.map((k) => k.kind)).toContain("web");
  });

  it("detects both C# EF Core and React web on mini-fullstack-csharp without guessing api", () => {
    const g = extract(MINI_FULLSTACK_CSHARP);
    expect(g.serviceProfile!.languages.map((l) => l.name)).toEqual(["csharp", "typescript"]);
    expect(g.serviceProfile!.frameworks.map((f) => f.name)).toEqual(["ef-core", "react"]);
    expect(g.serviceProfile!.kinds.map((k) => k.kind)).toEqual(["web"]);
    expect(g.serviceProfile!.databases.some((d) => d.engine === "efcore" && d.name === "ShopDbContext")).toBe(true);
  });

  it("detects multi-shell kinds (api, web, desktop, mcp) on domain-expert itself", () => {
    const root = resolve(import.meta.dirname, "../../..");
    const g = extract(root);
    const kinds = g.serviceProfile!.kinds.map((k) => k.kind);
    expect(kinds).toContain("api");
    expect(kinds).toContain("web");
    expect(kinds).toContain("desktop");
    expect(kinds).toContain("mcp");
    expect(g.serviceProfile!.frameworks.map((f) => f.name)).toEqual(
      expect.arrayContaining(["express", "react", "vite", "electron", "mcp-sdk", "zod"]),
    );
  });
});
