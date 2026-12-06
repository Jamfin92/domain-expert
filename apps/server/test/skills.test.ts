import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import type { LlmProvider } from "@psq/interpret";
import { createApp } from "../src/app.js";

const tempDirs: string[] = [];

function makeSkillFixture(): string {
  const dir = mkdtempSync(join(tmpdir(), "psq-skill-api-"));
  tempDirs.push(dir);
  mkdirSync(join(dir, "skills/tdd"), { recursive: true });
  writeFileSync(
    join(dir, "skills/tdd/SKILL.md"),
    [
      "---",
      "name: tdd",
      'description: "Use for \\"/tdd\\" or \\"regression test\\". Write a failing test first."',
      "disable-model-invocation: true",
      "---",
      "",
      "# TDD Bug Fix",
      "",
      "Make broken behavior executable before editing production code.",
      "",
      "## Guardrails",
      "",
      "- Do not weaken existing assertions to match broken behavior.",
    ].join("\n"),
  );
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("/api/skills endpoints", () => {
  it("opens, lists, inspects, refreshes, interprets, and closes a skill pack", async () => {
    const fixture = makeSkillFixture();
    const provider: LlmProvider = {
      tierConfigured: "local",
      cloudAllowed: false,
      async complete() {
        return JSON.stringify({
          tagline: "Turn a bug into a failing regression test before fixing production code.",
          whenToUse: "Use when a bug has a cheap local test path.",
          keyTakeaways: ["Write the failing test first.", "Confirm it passes after the fix."],
          watchOut: "Do not weaken existing assertions.",
        });
      },
    };

    const { app } = createApp(undefined, {
      skillPackRoots: [],
      interpretProvider: provider,
    });

    const empty = await request(app).get("/api/skills/packs").expect(200);
    expect(empty.body.packs).toEqual([]);

    const opened = await request(app)
      .post("/api/skills/packs")
      .send({ path: fixture })
      .expect(201);
    const id = opened.body.pack.id as string;
    expect(opened.body.pack.skillCount).toBe(1);

    const detail = await request(app).get(`/api/skills/packs/${id}`).expect(200);
    expect(detail.body.pack.skills[0].slug).toBe("tdd");
    expect(detail.body.guide.cards.tdd.tier).toBe("deterministic");

    const interpreted = await request(app)
      .post(`/api/skills/packs/${id}/interpret`)
      .send({ sync: true })
      .expect(200);
    expect(interpreted.body.guide.cards.tdd.tier).toBe("local");
    expect(interpreted.body.status.state).toBe("done");

    const refreshed = await request(app).post(`/api/skills/packs/${id}/refresh`).expect(200);
    expect(refreshed.body.pack.id).toBe(id);

    await request(app).delete(`/api/skills/packs/${id}`).expect(200);
    await request(app).get(`/api/skills/packs/${id}`).expect(404);
  });

  it("enforces bearer auth and rejects invalid paths cleanly", async () => {
    const { app } = createApp(undefined, { token: "secret-token", skillPackRoots: [] });

    await request(app).get("/api/skills/packs").expect(401);
    await request(app)
      .post("/api/skills/packs")
      .set("Authorization", "Bearer secret-token")
      .send({ path: "" })
      .expect(400);
  });
});
