import { readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extract } from "@psq/extract";
import type { EntityGraph } from "@psq/schema";
import { areaOfRoute, areasFor, callersOf, journeysOf, type Journey } from "../src/index.js";

const FIXTURES = resolve(dirname(fileURLToPath(import.meta.url)), "../../../test/fixtures");
const fx = (name: string): EntityGraph => extract(join(FIXTURES, name));
const pos = (p: { file: string; line: number } | null): string | null => (p ? `${p.file}:${p.line}` : null);
const byRoute = (js: Journey[], method: string, path: string): Journey =>
  js.find((j) => j.route.method === method && j.route.path === path)!;

type R = EntityGraph["routes"][number];
const route = (method: string, path: string, file: string, line: number, handler?: [string, string, string]): R => ({
  method,
  path,
  file,
  line,
  source: "attribute",
  ...(handler ? { handler: { type: handler[0], method: handler[1], file: handler[2], line } } : {}),
});
function graph(over: Partial<EntityGraph>): EntityGraph {
  return {
    kind: "entity", repo: "t", provider: "none", contextName: null, entities: [], relations: [], shapes: [],
    routes: [], clientCalls: [], components: [], entityRefs: [], warnings: [], ...over,
  };
}

/**
 * SYNTHETIC: the real mini-aspnet-routes graph plus one literal Component and
 * one ClientCall whose `matches` names `GET /api/Gadgets/{id}`. No fixture has
 * callers AND hops AND entities, so this tests the JOIN, not extraction.
 */
function withCaller(): EntityGraph {
  const g = fx("mini-aspnet-routes");
  g.components.push({ key: "web/GadgetPage.tsx#GadgetPage", name: "GadgetPage", file: "web/GadgetPage.tsx", line: 4, source: "inferred" });
  g.clientCalls.push({
    method: "GET", path: "/api/Gadgets/*", file: "web/GadgetPage.tsx", line: 9, enclosing: "load",
    matches: "GET /api/Gadgets/{id}", matchSource: "inferred",
    components: ["web/GadgetPage.tsx#GadgetPage"], componentsSource: "declared",
  });
  return g;
}

describe("journeysOf: the caller join (mini-fullstack-react)", () => {
  const js = journeysOf(fx("mini-fullstack-react"));

  it("joins each matched client call to its route, one caller per attributed component", () => {
    const j = byRoute(js, "GET", "/api/cards");
    expect(j.area).toBe("cards");
    expect(j.callers.map((c) => [c.component?.key ?? null, pos(c.component), pos(c.call), c.matchSource, c.componentsSource])).toEqual([
      ["src/components/admin/Panel.tsx#Panel", "src/components/admin/Panel.tsx:11", "src/components/admin/Panel.tsx:14", "inferred", "declared"],
      ["src/components/shop/Panel.tsx#Panel", "src/components/shop/Panel.tsx:6", "src/components/shop/Panel.tsx:8", "inferred", "declared"],
      [null, null, "src/lib/boot.ts:5", "inferred", null],
      ["src/components/admin/Card.tsx#Card", "src/components/admin/Card.tsx:11", "src/lib/save-card.ts:7", "inferred", "inferred"],
      ["src/components/shop/Card.tsx#Card", "src/components/shop/Card.tsx:11", "src/lib/save-card.ts:7", "inferred", "inferred"],
    ]);
  });

  it("gives an inline handler a journey with no hops", () => {
    const j = byRoute(js, "POST", "/api/admin/cards");
    expect(j.handler).toEqual({ type: "server", method: "<inline>", file: "server.ts", line: 25, inline: true });
    expect(j.route).toEqual({ method: "POST", path: "/api/admin/cards", source: "declared", file: "server.ts", line: 25 });
    expect(j.hops).toEqual([]);
    expect(j.entities).toEqual([]);
    expect(j.truncatedByDepth).toBe(false);
    expect(j.omittedNodes).toBe(0);
  });
});

describe("journeysOf: hops, entities and cites (mini-aspnet-routes)", () => {
  const js = journeysOf(fx("mini-aspnet-routes"));

  it("lists hops in walk order with each call site", () => {
    const j = byRoute(js, "GET", "/api/Gadgets/{id}");
    expect(j.handler).toMatchObject({ type: "GadgetsController", method: "Get", file: "Controllers/GadgetsController.cs", line: 20, inline: false });
    expect(j.hops.map((h) => [h.depth, `${h.type}.${h.method}`, pos(h.at), pos(h.calledAt), h.calledSource])).toEqual([
      [1, "GadgetService.Assemble", "Services/GadgetService.cs:17", "Controllers/GadgetsController.cs:20", "inferred"],
      [1, "IGadgetService.Assemble", "Services/IGadgetService.cs:5", "Controllers/GadgetsController.cs:20", "declared"],
      [2, "GadgetRepository.Load", "Repositories/GadgetRepository.cs:15", "Services/GadgetService.cs:19", "inferred"],
      [2, "IGadgetRepository.Load", "Repositories/IGadgetRepository.cs:7", "Services/GadgetService.cs:19", "declared"],
      [2, "GadgetService.Rebalance", "Services/GadgetService.cs:30", "Services/GadgetService.cs:20", "declared"],
      [3, "GadgetService.Settle", "Services/GadgetService.cs:35", "Services/GadgetService.cs:32", "declared"],
    ]);
    // first, a middle and the last hop all have distinct call sites: no hop borrows another's
    const sites = [j.hops[0]!, j.hops[2]!, j.hops[5]!].map((h) => pos(h.calledAt));
    expect(new Set(sites).size).toBe(3);
    expect(j.unresolvedCalls).toBe(2);
    expect(j.truncatedByDepth).toBe(false);
  });

  it("cites where the reaching method mentions each entity", () => {
    const j = byRoute(js, "GET", "/api/Gadgets/{id}");
    expect(j.entities).toEqual([
      { name: "Gadget", depth: 1, via: "GadgetService.Assemble", ambiguous: false,
        mention: { file: "Services/GadgetService.cs", line: 19, source: "inferred" } },
    ]);
    const r = byRoute(js, "PUT", "/api/Gadgets/{id}/retire");
    expect(r.entities.map((e) => [e.name, e.depth, e.via, e.ambiguous, pos(e.mention)])).toEqual([
      ["Gadget", 2, "GadgetRepository.Remove", false, "Repositories/GadgetRepository.cs:19"],
      ["Sprocket", 2, "EmailNotifier.Send", true, "Services/Notifiers.cs:9"],
      ["Widget", 2, "SmsNotifier.Send", true, "Services/Notifiers.cs:17"],
    ]);
  });

  it("takes the smallest (file, line) when a method mentions an entity twice", () => {
    const g = fx("mini-aspnet-routes");
    const ref = g.entityRefs.find((r) => r.type === "GadgetService" && r.method === "Assemble")!;
    g.entityRefs.unshift({ ...ref, line: 23 });
    g.entityRefs.push({ ...ref, line: 21 });
    const j = byRoute(journeysOf(g), "GET", "/api/Gadgets/{id}");
    expect(pos(j.entities[0]!.mention)).toBe("Services/GadgetService.cs:19");
  });

  it("marks a walk the depth cut", () => {
    const j = byRoute(js, "GET", "/api/Gadgets/deep");
    expect(j.truncatedByDepth).toBe(true);
    expect(j.hops.map((h) => h.depth)).toEqual([1, 2, 3, 4]);
    expect(byRoute(journeysOf(fx("mini-aspnet-routes"), { maxDepth: 1 }), "GET", "/api/Gadgets/deep").hops).toHaveLength(1);
  });
});

describe("journeysOf: the joined chain (synthetic caller on mini-aspnet-routes)", () => {
  it("carries caller, hops and entities in one journey", () => {
    const j = byRoute(journeysOf(withCaller()), "GET", "/api/Gadgets/{id}");
    expect(j.callers).toEqual([
      {
        component: { key: "web/GadgetPage.tsx#GadgetPage", name: "GadgetPage", file: "web/GadgetPage.tsx", line: 4, source: "inferred" },
        call: { file: "web/GadgetPage.tsx", line: 9, method: "GET", path: "/api/Gadgets/*" },
        matchSource: "inferred",
        componentsSource: "declared",
      },
    ]);
    expect(j.hops).toHaveLength(6);
    expect(j.entities.map((e) => e.name)).toEqual(["Gadget"]);
  });

  it("puts a journey with a caller first in its area, ahead of one with more entities", () => {
    const gadgets = journeysOf(withCaller()).filter((j) => j.area === "gadgets");
    expect(gadgets.map((j) => `${j.route.method} ${j.route.path}`)).toEqual([
      "GET /api/Gadgets/{id}", // the only one with a caller
      "PUT /api/Gadgets/{id}/retire", // 3 entities
      "GET /api/Gadgets/calc", // 1 entity
      "GET /api/Gadgets/deep", // 0, path order
      "GET /api/Gadgets/{id}/opaque",
    ]);
  });
});

describe("journeysOf: order and placement", () => {
  it("is deterministic", () => {
    expect(journeysOf(withCaller())).toEqual(journeysOf(withCaller()));
  });

  it("lists two routes sharing a METHOD path once each, in file/line order, each in one area", () => {
    // SYNTHETIC. `/dup` twice in one area (segment `dup`), written in descending
    // file order; `/{id}` twice with handlers in two directories, so the raw
    // string is in two areas while each Route belongs to one.
    const g = graph({
      routes: [
        route("GET", "/dup", "b/B.cs", 5, ["B", "Dup", "b/B.cs"]),
        route("GET", "/dup", "a/A.cs", 9, ["A", "Dup", "a/A.cs"]),
        route("GET", "/{id}", "y/Y.cs", 3, ["Y", "Get", "y/Y.cs"]),
        route("GET", "/{id}", "x/X.cs", 7, ["X", "Get", "x/X.cs"]),
      ],
    });
    const js = journeysOf(g);
    expect(js.map((j) => [j.area, j.route.file, j.route.line])).toEqual([
      ["dir:x", "x/X.cs", 7],
      ["dir:y", "y/Y.cs", 3],
      ["dup", "a/A.cs", 9],
      ["dup", "b/B.cs", 5],
    ]);
    // areasFor keeps its raw-string view: "GET /{id}" is listed under both directories.
    const areas = areasFor(g).areas.filter((a) => a.key.startsWith("dir:"));
    expect(areas.map((a) => a.routes)).toEqual([["GET /{id}"], ["GET /{id}"]]);
  });

  it("builds every journey from the uncapped areas: 41 areas, one with 37 routes", () => {
    // SYNTHETIC: more areas (40) and more routes per area (15) than the areas view shows.
    const routes: R[] = [];
    for (let i = 0; i < 37; i++) routes.push(route("GET", `/big/r${i}`, "Big.cs", i + 1, ["Big", `R${i}`, "Big.cs"]));
    for (let i = 0; i < 40; i++) routes.push(route("GET", `/a${String(i).padStart(2, "0")}`, "Small.cs", i + 1, ["Small", `S${i}`, "Small.cs"]));
    const js = journeysOf(graph({ routes }));
    expect(js).toHaveLength(77);
    expect(new Set(js.map((j) => j.area)).size).toBe(41);
    expect(js.filter((j) => j.area === "big")).toHaveLength(37);
  });

  it("skips a route with no handler", () => {
    const js = journeysOf(fx("mini-fullstack"));
    expect(js.map((j) => `${j.route.method} ${j.route.path}`).sort()).toEqual(["GET /api/items", "GET /api/items/:id", "POST /api/items"]);
  });
});

describe("areaOfRoute and callersOf agree with areasFor on every fixture", () => {
  const names = readdirSync(FIXTURES).filter((n) => n !== "not-a-project").sort();
  it.each(names)("%s", (name) => {
    const g = fx(name);
    const res = areasFor(g);
    for (const r of g.routes) {
      const where = areaOfRoute(r);
      const raw = `${r.method} ${r.path}`;
      if (where === null) expect(res.unassigned.routes).toContain(raw);
      else expect(res.areas.find((a) => a.key === where.key)!.routes).toContain(raw);
    }
    const callers = callersOf(g);
    expect([...callers.values()].flat()).toHaveLength(g.clientCalls.filter((c) => c.matches !== null).length);
    for (const [raw, cs] of callers) for (const c of cs) expect(c.matches).toBe(raw);
  });
});
