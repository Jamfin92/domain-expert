import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import request from "supertest";
import { describe, expect, it } from "vitest";
import type { LlmProvider } from "@psq/interpret";
import { createApp } from "../src/app.js";

const FIXTURE = resolve(import.meta.dirname, "../../../test/fixtures/mini-efcore");

describe("Guide & async hybrid interpret API (M4)", () => {
  it("serves instant deterministic guide offline and upgrades + persists verified local notes across restart", async () => {
    const stateDir = mkdtempSync(resolve(tmpdir(), "psq-interpret-api-"));
    try {
      const mockProvider: LlmProvider = {
        tierConfigured: "local",
        cloudAllowed: false,
        async complete(req) {
          if (req.prompt.includes("executive brief")) {
            return JSON.stringify({
              summary: "Models relational entities from the EF Core DbContext cleanly.",
              architecture: "Maps tables, keys, and quiz checks without touching runtime code.",
            });
          }
          if (req.prompt.includes("Explain entity")) {
            return JSON.stringify({
              role: "Stores entity records in the extracted EF Core schema.",
              relationships: "Connects to neighbor entities according to declared keys.",
            });
          }
          return JSON.stringify({
            whyItMatters: "Explains how this model constraint prevents broken joins.",
            mnemonic: "Check keys first.",
          });
        },
      };

      const { app, workspace } = createApp(undefined, { stateDir, interpretProvider: mockProvider });
      try {
        const opened = await request(app).post("/api/repos").send({ path: FIXTURE });
        expect(opened.status).toBe(201);
        const repoId = opened.body.repo.id as string;

        // Instant deterministic guide before running worker
        const initial = await request(app).get(`/api/repos/${repoId}/guide`);
        expect(initial.status).toBe(200);
        expect(initial.body.guide.brief.tier).toBe("deterministic");
        expect(initial.body.guide.brief.verified).toBe(true);

        // Run local interpretation synchronously for test determinism
        const runRes = await request(app)
          .post(`/api/repos/${repoId}/interpret/run`)
          .send({ sync: true });
        expect(runRes.status).toBe(200);
        expect(runRes.body.status.state).toBe("done");
        expect(runRes.body.guide.brief.tier).toBe("local");
        expect(runRes.body.guide.stats.llmItems).toBeGreaterThan(0);

        const statusRes = await request(app).get(`/api/repos/${repoId}/interpret/status`);
        expect(statusRes.status).toBe(200);
        expect(statusRes.body.status.state).toBe("done");
      } finally {
        workspace.closeAll();
      }

      // Restart survival with NO LLM configured -> persisted verified local guide still served!
      const { app: app2, workspace: ws2 } = createApp(undefined, { stateDir });
      try {
        await ws2.rehydrate();
        const repos = ws2.list();
        expect(repos).toHaveLength(1);
        const after = await request(app2).get(`/api/repos/${repos[0]!.id}/guide`);
        expect(after.status).toBe(200);
        expect(after.body.guide.brief.tier).toBe("local");
        expect(after.body.guide.brief.summary).toContain("EF Core DbContext");
      } finally {
        ws2.closeAll();
      }
    } finally {
      rmSync(stateDir, { recursive: true, force: true });
    }
  });
});
