import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "@psq/server";
import { SrsStore, type SrsWriteTraceEvent } from "../apps/server/src/srs-store.js";
import { InterpretStore } from "../apps/server/src/interpret-store.js";
import { InterpretEngine, type LlmProvider } from "@psq/interpret";
import { createInitialProgress, scheduleReview } from "@psq/srs";
import { extract } from "@psq/extract";
import { materialize, runQuery } from "@psq/quiz";

const REPO_ROOT = resolve(import.meta.dirname, "..");
const MINI_EFCORE = join(REPO_ROOT, "test", "fixtures", "mini-efcore");
const dirs: string[] = [];

function makeStateDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "psq-trace-"));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  while (dirs.length > 0) {
    rmSync(dirs.pop()!, { recursive: true, force: true });
  }
});

describe("TLA+ write-trace verification against real code (ADR-003)", () => {
  it("SrsStudyLoop trace: every persisted SrsStore write obeys TLA+ invariants and survives restart", () => {
    const stateDir = makeStateDir();
    const trace: SrsWriteTraceEvent[] = [];
    const store = new SrsStore({
      stateDir,
      subdir: "srs",
      onWrite: (ev) => trace.push(ev),
    });

    const repoId = "abcdef012345";
    const now = Date.UTC(2026, 11, 6, 12, 0, 0);
    let card = createInitialProgress("q-1", "hash-v1");

    // new -> learning -> review -> relearning -> review
    for (const [step, rating] of ([3, 3, 1, 3] as const).entries()) {
      card = scheduleReview(card, rating, now + step * 60_000, "hash-v1");
      expect(store.put(repoId, card)).toBe(true);
    }

    // Assert TLA+ SrsStudyLoop invariants across the entire recorded write trace
    expect(trace).toHaveLength(4);
    for (const ev of trace) {
      expect(ev.persisted).toBe(true);
      // NewStateMatchesZeroReps
      expect(ev.state === "new").toBe(ev.reps === 0);
      // LapsesBoundedByReps
      expect(ev.lapses).toBeLessThanOrEqual(ev.reps);
    }
    expect(trace.map((t) => t.state)).toEqual(["learning", "review", "relearning", "review"]);
    expect(trace.map((t) => t.lapses)).toEqual([0, 0, 1, 1]);

    // MemDiskCoherence across crash/restart: fresh store reads exact final state, 0 .tmp residue
    const srsDir = join(stateDir, "srs");
    expect(readdirSync(srsDir).filter((f) => f.endsWith(".tmp"))).toEqual([]);
    const reloaded = new SrsStore({ stateDir, subdir: "srs" }).getMap(repoId).get("q-1");
    expect(reloaded).toEqual(card);
  });

  it("QuizGradeSandbox trace: locked SQLite DB remains immutable and HTTP quiz hides answers until submit", async () => {
    const g = extract(MINI_EFCORE);
    const seeded = materialize(g, { seed: 1337, rows: 10 });
    try {
      const before = runQuery(seeded.db, 'SELECT COUNT(*) AS n FROM "Students"');
      expect(before.ok).toBe(true);
      // Attempt mutation (refused by sandbox + authorizer)
      const writeAttempt = runQuery(seeded.db, 'DELETE FROM "Students"');
      expect(writeAttempt.ok).toBe(false);
      const after = runQuery(seeded.db, 'SELECT COUNT(*) AS n FROM "Students"');
      expect(after).toEqual(before);
    } finally {
      seeded.close();
    }

    // HTTP AnswerSecrecy invariant: revealed = answered
    const { app, workspace } = createApp(undefined, { skillPackRoots: [] });
    try {
      const opened = await request(app).post("/api/repos").send({ path: MINI_EFCORE });
      expect(opened.status).toBe(201);
      const quiz = await request(app).post(`/api/repos/${opened.body.repo.id}/quiz`).send({ n: 2, seed: 1337 });
      expect(quiz.status).toBe(201);
      for (const q of quiz.body.questions) {
        expect(q).not.toHaveProperty("answerIndex");
        expect(q).not.toHaveProperty("answers");
        expect(q).not.toHaveProperty("referenceSql");
        expect(q).not.toHaveProperty("rationale");
      }
    } finally {
      workspace.closeAll();
    }
  });

  it("InterpretGuideVerify trace: unverified LLM slop never enters memory or disk cache", async () => {
    const stateDir = makeStateDir();
    const store = new InterpretStore({ stateDir });
    const hostileProvider: LlmProvider = {
      tierConfigured: "local",
      cloudAllowed: false,
      async complete() {
        return JSON.stringify({
          summary: "This comprehensive robust platform seamlessly leverages holistic synergy.",
          architectureNotes: ["Delve into seamless robust layers."],
        });
      },
    };
    const engine = new InterpretEngine({ provider: hostileProvider, persistence: store });
    const g = extract(MINI_EFCORE);
    const repoId = "123456abcdef";
    const guide = await engine.run(
      { repoId, repoName: "mini-efcore", graphDigest: "digest-1", graph: g, cards: [] },
      { force: true },
    );

    // LlmRequiresVerification + LocalOnlyForbidsCloud in memory & on disk
    expect(guide.brief.tier).toBe("deterministic");
    expect(guide.brief.verified).toBe(true);
    const disk = store.load(repoId);
    expect(disk).not.toBeNull();
    expect(disk!.brief.tier).toBe("deterministic");
    expect(disk!.brief.verified).toBe(true);
    for (const ent of Object.values(disk!.entities)) {
      expect(ent.verified).toBe(true);
      expect(ent.tier).not.toBe("cloud");
    }
  });

  it("SkillsInfographLesson trace: HTTP intermittent lesson loop enforces dailyNewCap and collision-free skill-srs persistence", async () => {
    const stateDir = makeStateDir();
    const { app, workspace } = createApp(undefined, {
      stateDir,
      skillPackRoots: [REPO_ROOT],
    });
    let packId = "";
    try {
      const list = await request(app).get("/api/skills/packs");
      expect(list.status).toBe(200);
      expect(list.body.packs.length).toBe(1);
      packId = list.body.packs[0].id;

      // Cap = 1 new card today
      const d1 = await request(app).get(`/api/skills/packs/${packId}/deck?dailyNewCap=1`);
      expect(d1.status).toBe(200);
      expect(d1.body.nextCard).not.toBeNull();
      const cardId = d1.body.nextCard.card.id;
      const canonical = d1.body.nextCard.card.canonicalAnswer;

      // Deterministic check
      const chk = await request(app)
        .post(`/api/skills/packs/${packId}/deck/check`)
        .send({ cardId, answer: canonical });
      expect(chk.status).toBe(200);
      expect(chk.body.result.correct).toBe(true);

      // Review rating 4 -> moves to review; dailyNewCap=1 now blocks further new cards
      const rev = await request(app)
        .post(`/api/skills/packs/${packId}/deck/review`)
        .send({ cardId, rating: 4, dailyNewCap: 1 });
      expect(rev.status).toBe(200);
      expect(rev.body.pacing.introducedToday).toBe(1);
      expect(rev.body.pacing.capped).toBe(true);
      expect(rev.body.nextCard).toBeNull();

      // Persisted cleanly in skill-srs/ (NOT srs/)
      expect(existsSync(join(stateDir, "skill-srs", `${packId}.json`))).toBe(true);
      expect(existsSync(join(stateDir, "srs", `${packId}.json`))).toBe(false);
    } finally {
      workspace.closeAll();
    }

    // Survives server restart
    const restarted = createApp(undefined, { stateDir, skillPackRoots: [REPO_ROOT] });
    try {
      const afterRestart = await request(restarted.app).get(`/api/skills/packs/${packId}/deck?dailyNewCap=1`);
      expect(afterRestart.status).toBe(200);
      expect(afterRestart.body.pacing.introducedToday).toBe(1);
      expect(afterRestart.body.pacing.capped).toBe(true);
      expect(afterRestart.body.nextCard).toBeNull();
    } finally {
      restarted.workspace.closeAll();
    }
  });
});
