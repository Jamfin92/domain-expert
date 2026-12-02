import { readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { journeysOf } from "@psq/graph";
import type { EntityGraph } from "@psq/schema";
import { Workspace } from "../../server/src/workspace.js";
import { tools, type Ctx } from "../src/tools.js";
import { HOW_TO_READ, WALKTHROUGH_BUDGET } from "../src/walkthrough.js";

const FIXTURES = resolve(dirname(fileURLToPath(import.meta.url)), "../../../test/fixtures");
const GRAPH_FIXTURES = readdirSync(FIXTURES).filter((n) => n !== "not-a-project").sort();

let ctx: Ctx;
beforeEach(() => {
  ctx = { workspace: new Workspace() };
});
afterEach(() => ctx.workspace.closeAll());

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const open = (name: string): EntityGraph => {
  const id = (tools.open_repo.run(ctx, { path: join(FIXTURES, name) }) as Json).id as string;
  return ctx.workspace.get(id)!.graph;
};
const walk = (args: Json = {}): string => tools.walkthrough.run(ctx, args) as string;
const section = (md: string, from: string, to: string): string => md.slice(md.indexOf(from), md.indexOf(to));
const journeysPart = (md: string): string => section(md, "## Journeys by area", "## Where the trail stops");
const factPart = (md: string): string => section(md, "## Journeys by area", "## What psq cannot see");
const lines = (s: string): string[] => s.split("\n");
const CITE = /[A-Za-z0-9_.\-/[\]]+\.[A-Za-z]+:\d+/;
const CITES = new RegExp(CITE.source, "g");

/** Lines in sections 3-4 that are allowed to carry no cite: headings, counts, omissions, fixed text. */
const NO_CITE: RegExp[] = [
  /^$/,
  /^#{2,3} /,
  /^- no journeys/,
  /^ {2}- called from: no client call matched$/,
  /^ {2}- calls:$/,
  /^ {2}- calls: none psq resolved$/,
  /^ {2}- calls: not read \(this graph carries no call edges\)$/,
  /^ {2}- touches:$/,
  /^ {2}- touches: none psq can see$/,
  /^ {2}- unresolved calls: \d+$/,
  /^ {2}- walk cut at depth \d+$/,
  /^ *- … \d+ more /,
  /^- [a-z ()]+: \d+$/,
];

/**
 * SYNTHETIC: the real mini-aspnet-routes graph plus one literal Component and
 * one ClientCall matching `GET /api/Gadgets/{id}`. It tests the join, not extraction.
 */
function addCaller(g: EntityGraph): void {
  g.components.push({ key: "web/GadgetPage.tsx#GadgetPage", name: "GadgetPage", file: "web/GadgetPage.tsx", line: 4, source: "inferred" });
  g.clientCalls.push({
    method: "GET", path: "/api/Gadgets/*", file: "web/GadgetPage.tsx", line: 9, enclosing: "load",
    matches: "GET /api/Gadgets/{id}", matchSource: "inferred",
    components: ["web/GadgetPage.tsx#GadgetPage"], componentsSource: "declared",
  });
}

/** SYNTHETIC: replace an opened graph's routes and client calls with generated ones. */
function synthetic(g: EntityGraph, areas: Array<[key: string, routes: number]>, callersPerRoute: number): void {
  g.routes.length = 0;
  g.clientCalls.length = 0;
  g.components.length = 0;
  g.entityRefs.length = 0;
  delete g.calls;
  for (const [key, n] of areas) {
    for (let i = 0; i < n; i++) {
      const path = `/api/${key}/endpoint-number-${String(i).padStart(3, "0")}`;
      const file = `Controllers/${key}/SomeFairlyLongControllerName.cs`;
      g.routes.push({
        method: "GET", path, file, line: i + 1, source: "attribute",
        handler: { type: `${key}Controller`, method: `HandleEndpointNumber${i}`, file, line: i + 2 },
      });
      for (let c = 0; c < callersPerRoute; c++) {
        g.clientCalls.push({
          method: "GET", path, file: `web/src/pages/${key}/SomeClientPage${c}.tsx`, line: i + 1, enclosing: null,
          matches: `GET ${path}`, matchSource: "inferred", components: [], componentsSource: null,
        });
      }
    }
  }
}

const journeyLines = (part: string): string[] => lines(part).filter((l) => l.startsWith("- `"));
const areaBlock = (md: string, key: string): string => {
  const part = journeysPart(md);
  const start = part.indexOf(`### \`${key}\``);
  const end = part.indexOf("\n### ", start + 1);
  return part.slice(start, end === -1 ? undefined : end);
};

describe("walkthrough: journeys rendered with cites", () => {
  it("renders the joined chain for a route with a caller (synthetic caller on mini-aspnet-routes)", () => {
    addCaller(open("mini-aspnet-routes"));
    const block = areaBlock(walk(), "gadgets");
    const first = block.slice(block.indexOf("- `"), block.indexOf("\n- `", block.indexOf("- `") + 1));
    expect(lines(first)).toEqual([
      "- `GET /api/Gadgets/{id}` — route at Controllers/GadgetsController.cs:19 (attribute)",
      "  - called from: GadgetPage (inferred component) at web/GadgetPage.tsx:4, call at web/GadgetPage.tsx:9 — attributed (declared), matched (inferred)",
      "  - handler: GadgetsController.Get at Controllers/GadgetsController.cs:20",
      "  - calls:",
      "    - 1 · GadgetService.Assemble (Services/GadgetService.cs:17) · called at Controllers/GadgetsController.cs:20 (inferred)",
      "    - 1 · IGadgetService.Assemble (Services/IGadgetService.cs:5) · called at Controllers/GadgetsController.cs:20",
      "    - 2 · GadgetRepository.Load (Repositories/GadgetRepository.cs:15) · called at Services/GadgetService.cs:19 (inferred)",
      "    - 2 · IGadgetRepository.Load (Repositories/IGadgetRepository.cs:7) · called at Services/GadgetService.cs:19",
      "    - 2 · GadgetService.Rebalance (Services/GadgetService.cs:30) · called at Services/GadgetService.cs:20",
      "    - 3 · GadgetService.Settle (Services/GadgetService.cs:35) · called at Services/GadgetService.cs:32",
      "  - unresolved calls: 2",
      "  - touches:",
      "    - Gadget · depth 1 via GadgetService.Assemble · mentioned at Services/GadgetService.cs:19 (inferred)",
    ]);
  });

  it("says an inline handler is not followed", () => {
    open("mini-fullstack-react");
    expect(walk()).toContain("  - handler: inline handler at server.ts:30 (psq does not follow calls inside it)");
  });

  it("marks the ambiguous and the depth-cut walks", () => {
    open("mini-aspnet-routes");
    const md = walk();
    expect(md).toContain("    - 2 · EmailNotifier.Send (Services/Notifiers.cs:7) · called at Services/GadgetService.cs:26 (inferred) (ambiguous)");
    expect(md).toContain("    - Sprocket · depth 2 via EmailNotifier.Send · mentioned at Services/Notifiers.cs:9 (inferred) (ambiguous)");
    expect(areaBlock(md, "gadgets")).toContain("  - walk cut at depth 4");
    expect(areaBlock(walk({ maxDepth: 10 }), "gadgets")).not.toContain("walk cut at depth");
  });

  it.each(GRAPH_FIXTURES)("every fact line in sections 3-4 carries a file:line cite: %s", (name) => {
    open(name);
    for (const l of lines(factPart(walk()))) {
      if (NO_CITE.some((re) => re.test(l))) continue;
      expect(l, name).toMatch(CITE);
    }
  });

  it("cites nothing the journey data does not hold", () => {
    const g = open("mini-aspnet-routes");
    addCaller(g);
    const data = new Set<string>();
    const add = (p: { file: string; line: number } | null): void => {
      if (p) data.add(`${p.file}:${p.line}`);
    };
    for (const j of journeysOf(g)) {
      add(j.route);
      add(j.handler);
      for (const c of j.callers) {
        add(c.component);
        add(c.call);
      }
      for (const h of j.hops) {
        add(h.at);
        add(h.calledAt);
      }
      for (const e of j.entities) add(e.mention);
    }
    const cited = journeysPart(walk()).match(CITES) ?? [];
    expect(cited.length).toBeGreaterThan(50);
    for (const c of cited) expect(data, c).toContain(c);
  });

  it("rejects an unknown area with the valid keys", () => {
    open("mini-aspnet-routes");
    expect(() => walk({ area: "nope" })).toThrow(/No area "nope"\. Areas: .*gadgets.*widgets/);
  });
});

describe("walkthrough: inference marking", () => {
  it("contrasts declared and inferred attribution, and always marks the route match", () => {
    open("mini-fullstack-react");
    const called = lines(walk()).filter((l) => l.startsWith("  - called from: ") && l.includes("call at "));
    expect(called).toHaveLength(7);
    for (const l of called) expect(l).toMatch(/matched \(inferred\)$/);
    expect(called.filter((l) => l.includes("attributed (declared)"))).toHaveLength(4);
    expect(called.filter((l) => l.includes("attributed (inferred)"))).toEqual([
      "  - called from: Card (inferred component) at src/components/admin/Card.tsx:11, call at src/lib/save-card.ts:7 — attributed (inferred), matched (inferred)",
      "  - called from: Card (inferred component) at src/components/shop/Card.tsx:11, call at src/lib/save-card.ts:7 — attributed (inferred), matched (inferred)",
    ]);
  });

  it("marks an inferred call edge and leaves a declared one plain", () => {
    open("mini-aspnet-routes");
    const md = walk();
    expect(md).toContain("· GadgetService.Assemble (Services/GadgetService.cs:17) · called at Controllers/GadgetsController.cs:20 (inferred)\n");
    expect(md).toContain("· IGadgetService.Assemble (Services/IGadgetService.cs:5) · called at Controllers/GadgetsController.cs:20\n");
  });
});

describe("walkthrough: repo-level lines, said once", () => {
  it("still lists journeys on a repo with no entities", () => {
    open("mini-aspnet-nested-generics");
    const md = walk();
    expect(md.match(/^no entities psq can see/gm)).toHaveLength(1);
    expect(journeyLines(journeysPart(md))).toHaveLength(4);
  });

  it("says once that a backend-only repo has no client code, never per journey", () => {
    open("mini-aspnet-routes");
    const md = walk();
    expect(md.match(/^no client code read$/gm)).toHaveLength(1);
    expect(md).not.toContain("no client call matched");
    expect(md).not.toContain("no routes read");
  });

  it("says a client-only repo has no routes", () => {
    open("mini-react");
    const md = walk();
    expect(md.match(/^no routes read$/gm)).toHaveLength(1);
    expect(md).toContain("- no journeys: psq read no routes");
    expect(md).not.toContain("no client code read");
  });

  it("says per journey when a repo with client code has no caller for the route", () => {
    // SYNTHETIC: drop the calls that match GET /api/cards from mini-fullstack-react.
    const g = open("mini-fullstack-react");
    const keep = g.clientCalls.filter((c) => c.matches !== "GET /api/cards");
    g.clientCalls.splice(0, g.clientCalls.length, ...keep);
    const md = walk();
    expect(areaBlock(md, "cards")).toContain("  - called from: no client call matched");
    expect(areaBlock(md, "admin")).not.toContain("no client call matched");
    expect(md).not.toContain("no client code read");
  });

  it("keeps the fixed sections whole", () => {
    open("mini-fullstack");
    const md = walk();
    for (const l of HOW_TO_READ) expect(md).toContain(l);
    expect(md).toContain("## What psq cannot see");
  });
});

describe("walkthrough: where the trail stops", () => {
  it("lists an unmatched call and a handler-less route exactly once, with a cite", () => {
    open("mini-fullstack");
    const md = walk();
    expect(md.match(/POST \/api\/orders` at client\.ts:41/g)).toHaveLength(1);
    expect(md).toContain("  - `POST /api/orders` at client.ts:41 (also attributed to no component)");
    expect(md.match(/`GET \/health` at server\.ts:33/g)).toHaveLength(1);
    expect(md).toContain("- routes with no handler psq could name: 1");
    expect(md).toContain("- client calls that match no route psq read (unmatched): 1");
    expect(md).toContain("- matched client calls attributed to no component (unattributed): 7");
  });
});

describe("walkthrough: budget and omissions", () => {
  // SYNTHETIC: 7 areas of 21 routes (odd), 3 callers each, plus one area of 151.
  const AREAS: Array<[string, number]> = [
    ...["alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf"].map((k): [string, number] => [k, 21]),
    ["huge", 151],
  ];

  it("stays under budget and counts each area's cut as total minus shown", () => {
    synthetic(open("mini-aspnet-routes"), AREAS, 3);
    const md = walk();
    expect(md.length).toBeLessThanOrEqual(WALKTHROUGH_BUDGET);
    for (const [key, total] of AREAS) {
      const block = areaBlock(md, key);
      const shown = journeyLines(block).length;
      expect(shown, key).toBeGreaterThan(0);
      expect(shown, key).toBeLessThan(total);
      expect(block, key).toContain(
        `- … ${total - shown} more journeys not shown in this area (use walkthrough {"area":"${key}"})`,
      );
    }
  });

  it("an area that fits returns every journey, so exactly the omitted ones are the rest", () => {
    synthetic(open("mini-aspnet-routes"), AREAS, 3);
    const whole = journeyLines(areaBlock(walk(), "alpha"));
    const one = walk({ area: "alpha" });
    expect(one.length).toBeLessThanOrEqual(WALKTHROUGH_BUDGET);
    const all = journeyLines(journeysPart(one));
    expect(all).toHaveLength(21);
    expect(one).not.toContain("more journeys not shown");
    for (const l of whole) expect(all).toContain(l);
    expect(all.length - whole.length).toBe(21 - whole.length);
  });

  it("an area that does not fit is cut with flow pointers, never pointing back to walkthrough", () => {
    synthetic(open("mini-aspnet-routes"), AREAS, 3);
    const md = walk({ area: "huge" });
    expect(md.length).toBeLessThanOrEqual(WALKTHROUGH_BUDGET);
    const shown = journeyLines(journeysPart(md)).length;
    expect(shown).toBeGreaterThan(0);
    expect(shown).toBeLessThan(151);
    const omission = lines(md).find((l) => l.startsWith("- … ") && l.includes("more journeys not shown"))!;
    expect(omission.startsWith(`- … ${151 - shown} more journeys not shown: flow {"route":"GET /api/huge/`)).toBe(true);
    expect(omission).not.toContain("walkthrough");
    const pointers = omission.match(/flow \{"route":"[^"]+"\}/g)!;
    const rest = Number(/… and (\d+) more$/.exec(omission)?.[1] ?? 0);
    expect(pointers.length + rest).toBe(151 - shown);
  });

  it("cuts whole areas when the smallest scale is still over budget, counting areas and journeys apart", () => {
    // SYNTHETIC: 400 areas with 1-3 journeys each (i % 3 + 1), so omitted areas and omitted journeys differ.
    const per = (i: number): number => (i % 3) + 1;
    const many = Array.from({ length: 400 }, (_, i): [string, number] => [`area${String(i).padStart(3, "0")}`, per(i)]);
    synthetic(open("mini-aspnet-routes"), many, 1);
    const md = walk();
    expect(md.length).toBeLessThanOrEqual(WALKTHROUGH_BUDGET);
    const shownAreas = (journeysPart(md).match(/^### /gm) ?? []).length;
    expect(shownAreas).toBeGreaterThan(0);
    expect(shownAreas).toBeLessThan(400);
    // The areas shown are the first ones, in key order.
    let omittedJourneys = 0;
    for (let i = shownAreas; i < 400; i++) omittedJourneys += per(i);
    expect(omittedJourneys).not.toBe(400 - shownAreas);
    expect(md).toContain(
      `- … ${400 - shownAreas} more areas (${omittedJourneys} journeys) not shown (use walkthrough {"area":"<key>"} with one of: `,
    );
    expect(md).toContain("## What psq cannot see");
  });
});

describe("walkthrough: scale pairs", () => {
  /** SYNTHETIC: 5 areas of 30 routes, `callers` callers each, no entities. */
  const setup = (callers: number): void => synthetic(open("mini-aspnet-routes"), ["a", "b", "c", "d", "e"].map((k): [string, number] => [k, 30]), callers);

  it("shrinks the per-journey lists before the per-area journey cap", () => {
    setup(12);
    const md = walk();
    expect(md.length).toBeLessThanOrEqual(WALKTHROUGH_BUDGET);
    const note = lines(md).find((l) => l.startsWith("> Lists are cut"))!;
    // (0.5, 0.25) is the pair that fit: 6 journeys per area, 1 caller each. (0.5, 0.5) was tried first and did not fit.
    expect(note).toContain("journeys per area to 50%");
    expect(note).toContain("journey to 25% of");
    for (const k of ["a", "b", "c", "d", "e"]) {
      const block = areaBlock(md, k);
      expect(journeyLines(block), k).toHaveLength(6);
      expect(block).toContain("- … 24 more journeys not shown in this area");
    }
    expect(lines(md).filter((l) => l.startsWith("  - called from:") && l.includes("call at")).length).toBe(30);
  });
});

describe("walkthrough: components marked inferred", () => {
  it("marks an inferred component and leaves a declared one plain", () => {
    // SYNTHETIC: one component, once with source inferred and once declared.
    for (const [source, marked] of [["inferred", true], ["declared", false]] as const) {
      const g = open("mini-aspnet-routes");
      addCaller(g);
      g.components[0]!.source = source;
      const md = walk();
      const line = lines(md).find((l) => l.includes("called from: GadgetPage"))!;
      expect(line.startsWith("  - called from: GadgetPage" + (marked ? " (inferred component)" : "") + " at web/GadgetPage.tsx:4"), source).toBe(true);
      expect(md.includes("GadgetPage (inferred component)"), source).toBe(marked);
      ctx.workspace.closeAll();
      ctx = { workspace: new Workspace() };
    }
  });
});

describe("walkthrough: routes sharing METHOD path", () => {
  // SYNTHETIC: three pairs of routes sharing "GET /api/s/<n>"; each handler mentions 12 entities,
  // so "more entities not shown" prints a pointer for it (the cap is 10).
  const SHARED: Array<[path: string, file: string, type: string, method: string]> = [
    ["/api/s/one", "S/OneA.cs", "Solo", "Go"], // Solo.Go is declared in one file only
    ["/api/s/one", "S/OneB.cs", "Twin", "Run"],
    ["/api/s/two", "S/TwoA.cs", "Twin", "Run"], // Twin.Run is declared in two files
    ["/api/s/two", "S/TwoB.cs", "Other", "Eh"],
  ];
  const build = (): EntityGraph => {
    const g = open("mini-aspnet-routes");
    g.routes.length = 0;
    g.clientCalls.length = 0;
    g.components.length = 0;
    g.entityRefs.length = 0;
    delete g.calls;
    SHARED.forEach(([path, file, type, method], i) => {
      g.routes.push({ method: "GET", path, file, line: 3, source: "attribute", handler: { type, method, file, line: 4 } });
      for (let e = 0; e < 12; e++) {
        g.entityRefs.push({ entity: `Ent${String(e).padStart(2, "0")}`, file, line: 10 + i + e, type, method, via: "type", source: "inferred" } as never);
      }
    });
    return g;
  };

  it("prints a handler pointer that flow accepts, or says flow cannot pick the route", () => {
    const g = build();
    const md = walk();
    const block = lines(md).filter((l) => l.includes("more entities not shown"));
    expect(block).toHaveLength(4);
    // one/A: handler Solo.Go is in one file: a pointer the flow tool resolves.
    const solo = '(use flow {"handler":{"type":"Solo","method":"Go"}})';
    expect(block.filter((l) => l.includes(solo))).toHaveLength(1);
    // Parse the printed pointer back and call the real tool with it.
    const printed = /flow (\{"handler":\{"type":"Solo","method":"Go"\}\})/.exec(md)![1]!;
    const flow = tools.flow.run(ctx, JSON.parse(printed)) as Json;
    expect(JSON.stringify(flow)).toContain("Solo");
    expect(JSON.stringify(flow)).toContain("S/OneA.cs");
    // one/B and two/A: Twin.Run is in two files; two/B: Other.Eh is in one file.
    expect(block.filter((l) => l.includes('(flow cannot pick this route: 2 routes share "GET /api/s/one")'))).toHaveLength(1);
    expect(block.filter((l) => l.includes('(flow cannot pick this route: 2 routes share "GET /api/s/two")'))).toHaveLength(1);
    expect(block.filter((l) => l.includes('(use flow {"handler":{"type":"Other","method":"Eh"}})'))).toHaveLength(1);
    expect(md).not.toContain('flow {"route":"GET /api/s/');
    // The route form really is a dead end, and Twin.Run really cannot be picked by handler.
    expect(() => tools.flow.run(ctx, { route: "GET /api/s/one" })).toThrow(/matches 2 routes/);
    expect(() => tools.flow.run(ctx, { handler: { type: "Twin", method: "Run" } })).toThrow(/declared in 2 files/);
    expect(g.routes).toHaveLength(4);
  });

  it("leaves the pointer of an unshared route as the route form", () => {
    const g = build();
    g.routes.push({
      method: "GET", path: "/api/s/solo", file: "S/Solo.cs", line: 3, source: "attribute",
      handler: { type: "Lone", method: "Get", file: "S/Solo.cs", line: 4 },
    });
    for (let e = 0; e < 12; e++) {
      g.entityRefs.push({ entity: `Ent${String(e).padStart(2, "0")}`, file: "S/Solo.cs", line: 10 + e, type: "Lone", method: "Get", via: "type", source: "inferred" } as never);
    }
    expect(walk()).toContain('more entities not shown (use flow {"route":"GET /api/s/solo"})');
  });
});
