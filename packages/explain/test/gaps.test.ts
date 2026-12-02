import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extract } from "@psq/extract";
import { areasFor } from "@psq/graph";
import { areaKeysOf, checkArea, repoGaps } from "../src/index.js";

/**
 * The shared repo-level gaps and area-key check. The walkthrough, the CLI and
 * `GET /api/repos/:id/journeys` all read these, so the three cannot drift.
 */
const FIXTURES = resolve(dirname(fileURLToPath(import.meta.url)), "../../../test/fixtures");
const fx = (name: string) => extract(join(FIXTURES, name));

describe("repoGaps", () => {
  it("is all clear on a repo with entities, routes and client code", () => {
    expect(repoGaps(fx("mini-fullstack-react"))).toEqual({ noEntities: null, noClientCode: false, noRoutes: false });
  });

  it("flags only the missing client code on a backend-only repo", () => {
    expect(repoGaps(fx("mini-aspnet-routes"))).toEqual({ noEntities: null, noClientCode: true, noRoutes: false });
  });

  it("carries the coverage reason when there are no entities", () => {
    const g = fx("mini-types-only");
    expect(g.entities).toHaveLength(0);
    const reason = g.coverage?.entities.reason;
    expect(typeof reason).toBe("string");
    expect(repoGaps(g).noEntities).toEqual({ reason });
    expect(repoGaps(g).noEntities!.reason).toBe("no CREATE TABLE literal among 2 TypeScript files");
  });

  it("flags no routes on a client-only repo", () => {
    const gaps = repoGaps(fx("mini-react"));
    expect(gaps.noRoutes).toBe(true);
    expect(gaps.noClientCode).toBe(false);
  });

  it("counts components alone as client code (the check is an OR)", () => {
    // SYNTHETIC: mini-react with every client call dropped; its components stay.
    const g = fx("mini-react");
    expect(g.components.length).toBeGreaterThan(0);
    g.clientCalls.splice(0, g.clientCalls.length);
    expect(repoGaps(g).noClientCode).toBe(false);
    g.components.splice(0, g.components.length);
    expect(repoGaps(g).noClientCode).toBe(true);
  });
});

describe("areaKeysOf / checkArea", () => {
  it("lists every areasFor key in areasFor order", () => {
    for (const name of ["mini-aspnet-routes", "mini-node-handlers", "mini-types-only"]) {
      const g = fx(name);
      expect(areaKeysOf(g)).toEqual(areasFor(g).areas.map((a) => a.key));
    }
  });

  it("returns a valid key unchanged and throws the walkthrough's message otherwise", () => {
    const g = fx("mini-aspnet-routes");
    const keys = areaKeysOf(g);
    expect(checkArea(g, keys[0]!)).toBe(keys[0]);
    expect(() => checkArea(g, "no-such-area")).toThrow(`No area "no-such-area". Areas: ${keys.join(", ")}.`);
    expect(() => checkArea(g, "")).toThrow(`No area "". Areas: ${keys.join(", ")}.`);
    expect(() => checkArea(fx("mini-types-only"), "x")).toThrow(
      'No area "x". Areas: (none: psq placed no route in an area).',
    );
  });
});
