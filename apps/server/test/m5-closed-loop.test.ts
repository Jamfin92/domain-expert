import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";

const FIXTURE = resolve(import.meta.dirname, "../../../test/fixtures/mini-node");

describe("M5 closed-loop endpoints (/packet, /refresh, /refresh-by-path)", () => {
  it("builds a bounded provenance-stamped task grounding packet with zero host path leakage", async () => {
    const { app, workspace } = createApp();
    try {
      const opened = await request(app).post("/api/repos").send({ path: FIXTURE });
      expect(opened.status).toBe(201);
      const repoId = opened.body.repo.id as string;

      const res = await request(app)
        .get(`/api/repos/${repoId}/packet`)
        .query({ query: "fix sessions table drift", maxChars: 2400 });
      expect(res.status).toBe(200);
      const packet = res.body.packet;
      expect(packet.repoId).toBe(repoId);
      expect(packet.snapshot.extractorVersion).toBeGreaterThan(0);
      expect(packet.snapshot.graphDigest).toBeTruthy();
      expect(packet.counts.entities).toBeGreaterThan(0);
      expect(packet.markdown.length).toBeLessThanOrEqual(2400);
      expect(packet.markdown).toContain("### Grounding Packet:");
      // Never leak absolute host path into agent grounding packets
      expect(packet.markdown).not.toContain(FIXTURE);
    } finally {
      workspace.closeAll();
    }
  });

  it("re-extracts on /refresh and /refresh-by-path, detects newly drifted SRS cards, and updates /profile counts", async () => {
    const work = mkdtempSync(resolve(tmpdir(), "psq-m5-refresh-"));
    const repoCopy = resolve(work, "mini-node-copy");
    const stateDir = resolve(work, "state");
    cpSync(FIXTURE, repoCopy, { recursive: true });

    const { app, workspace } = createApp(undefined, { stateDir });
    try {
      const opened = await request(app).post("/api/repos").send({ path: repoCopy });
      expect(opened.status).toBe(201);
      const repoId = opened.body.repo.id as string;

      // Review one card so it has stored factHash progress
      const deckRes = await request(app).get(`/api/repos/${repoId}/deck`);
      expect(deckRes.status).toBe(200);
      const cardId = deckRes.body.nextCard.card.id as string;
      const reviewRes = await request(app)
        .post(`/api/repos/${repoId}/deck/review`)
        .send({ cardId, rating: 3 });
      expect(reviewRes.status).toBe(200);

      // Mutate the SQL schema inside the temp copy to simulate a merged commit
      const schemaFile = resolve(repoCopy, "db.ts");
      const beforeSql = readFileSync(schemaFile, "utf8");
      writeFileSync(schemaFile, `${beforeSql}\n// schema touched by merged commit\n`, "utf8");

      // Refresh by path (webhook called after a merge)
      const refresh = await request(app)
        .post("/api/repos/refresh-by-path")
        .send({ path: repoCopy, interpret: true });
      expect(refresh.status).toBe(200);
      expect(refresh.body.graphChanged).toBe(true);
      expect(refresh.body.prevDigest).not.toBe(refresh.body.nextDigest);
      expect(refresh.body.interpretQueued).toBe(true);
      expect(refresh.body.srs.total).toBeGreaterThan(0);

      // Unknown path without openIfMissing fails cleanly with 404
      const missing = await request(app)
        .post("/api/repos/refresh-by-path")
        .send({ path: resolve(work, "nonexistent") });
      expect(missing.status).toBe(404);

      // Profile now exposes driftedCards & dueCards for triage consumers
      const profile = await request(app).get(`/api/repos/${repoId}/profile`);
      expect(profile.status).toBe(200);
      expect(typeof profile.body.counts.driftedCards).toBe("number");
      expect(typeof profile.body.counts.dueCards).toBe("number");
    } finally {
      workspace.closeAll();
      rmSync(work, { recursive: true, force: true });
    }
  });
});
