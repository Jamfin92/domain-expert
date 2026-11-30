import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";

const FIXTURE = resolve(import.meta.dirname, "../../../test/fixtures/mini-efcore");

describe("SRS Anki deck API & persistence (M3)", () => {
  it("serves deck summary, verifies answers deterministically, persists reviews across restart, suspends, and exports TSV/.apkg", async () => {
    const stateDir = mkdtempSync(resolve(tmpdir(), "psq-srs-api-"));
    try {
      const { app, workspace } = createApp(undefined, { stateDir });
      try {
        const opened = await request(app).post("/api/repos").send({ path: FIXTURE });
        expect(opened.status).toBe(201);
        const repoId = opened.body.repo.id as string;

        const deck1 = await request(app).get(`/api/repos/${repoId}/deck`);
        expect(deck1.status).toBe(200);
        expect(deck1.body.summary.total).toBeGreaterThan(5);
        expect(deck1.body.summary.newCount).toBe(deck1.body.summary.total);
        expect(deck1.body.nextCard).toBeTruthy();
        expect(deck1.body.nextCard.previews).toHaveLength(4);

        const firstCardId = deck1.body.nextCard.card.id as string;

        // Deterministic answer check endpoint
        const checked = await request(app)
          .post(`/api/repos/${repoId}/deck/check`)
          .send({ cardId: firstCardId, given: "definitely-wrong-answer-xyz" });
        expect(checked.status).toBe(200);
        expect(checked.body.result.correct).toBe(false);
        expect(checked.body.suggestedRating).toBe(1);

        // Rate Easy (4) -> moves out of new into review
        const reviewed = await request(app)
          .post(`/api/repos/${repoId}/deck/review`)
          .send({ cardId: firstCardId, rating: 4 });
        expect(reviewed.status).toBe(200);
        expect(reviewed.body.progress.state).toBe("review");
        expect(reviewed.body.progress.reps).toBe(1);
        expect(reviewed.body.summary.review).toBe(1);
        expect(reviewed.body.nextCard.card.id).not.toBe(firstCardId);

        // Suspend the next card
        const secondCardId = reviewed.body.nextCard.card.id as string;
        const suspended = await request(app)
          .post(`/api/repos/${repoId}/deck/suspend`)
          .send({ cardId: secondCardId, suspended: true });
        expect(suspended.status).toBe(200);
        expect(suspended.body.summary.suspended).toBe(1);

        // Card browser filter
        const browser = await request(app).get(`/api/repos/${repoId}/deck/cards?state=suspended`);
        expect(browser.status).toBe(200);
        expect(browser.body.total).toBe(1);
        expect(browser.body.cards[0].card.id).toBe(secondCardId);

        // Exports: TSV and .apkg
        const tsvRes = await request(app).get(`/api/repos/${repoId}/deck/export?format=tsv`);
        expect(tsvRes.status).toBe(200);
        expect(tsvRes.text).toContain("#separator:tab");

        const apkgRes = await request(app)
          .get(`/api/repos/${repoId}/deck/export?format=apkg`)
          .buffer(true)
          .parse((res, cb) => {
            const chunks: Buffer[] = [];
            res.on("data", (c: Buffer) => chunks.push(c));
            res.on("end", () => cb(null, Buffer.concat(chunks)));
          });
        expect(apkgRes.status).toBe(200);
        // PKZIP magic bytes "PK\x03\x04"
        expect((apkgRes.body as Buffer).subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))).toBe(true);
      } finally {
        workspace.closeAll();
      }

      // Restart survival: fresh createApp pointing at the same stateDir
      const { app: app2, workspace: ws2 } = createApp(undefined, { stateDir });
      try {
        await ws2.rehydrate();
        const repos = ws2.list();
        expect(repos).toHaveLength(1);
        const deckAfter = await request(app2).get(`/api/repos/${repos[0]!.id}/deck`);
        expect(deckAfter.status).toBe(200);
        expect(deckAfter.body.summary.review).toBe(1);
        expect(deckAfter.body.summary.suspended).toBe(1);
      } finally {
        ws2.closeAll();
      }
    } finally {
      rmSync(stateDir, { recursive: true, force: true });
    }
  });
});
