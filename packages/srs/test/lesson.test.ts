import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { extractSkillPack } from "@psq/extract";
import { grade, modelAnswer, selftest } from "@psq/quiz";
import {
  DEFAULT_DAILY_NEW_CAP,
  computeLessonPacing,
  createInitialProgress,
  exportAnkiApkg,
  exportAnkiTsv,
  projectSkillPackCards,
  projectSkillPackQuestions,
  scheduleReview,
  selectNextLessonCard,
  type CardProgress,
} from "../src/index.js";

const REPO_ROOT = resolve(import.meta.dirname, "../../..");

describe("intermittent lesson plan (ADR-005)", () => {
  it("extracts domain-expert skills, ADRs, and golden paths with zero warnings", () => {
    const pack = extractSkillPack(REPO_ROOT);
    expect(pack.warnings).toEqual([]);
    const kinds = new Set(pack.skills.map((s) => s.kind));
    expect(kinds.has("skill")).toBe(true);
    expect(kinds.has("adr")).toBe(true);
    expect(kinds.has("golden-path")).toBe(true);
    expect(pack.skills.some((s) => s.slug === "golden-path-lock")).toBe(true);
    expect(pack.skills.some((s) => s.slug.startsWith("adr-001"))).toBe(true);
    expect(pack.skills.some((s) => s.slug === "path-srs-study-loop")).toBe(true);
  });

  it("projects deterministic failable questions that pass @psq/quiz selftest with 0 findings", () => {
    const pack = extractSkillPack(REPO_ROOT);
    const q1 = projectSkillPackQuestions(pack, 1337);
    const q2 = projectSkillPackQuestions(pack, 1337);
    expect(q1.length).toBeGreaterThanOrEqual(10);
    expect(q1).toEqual(q2);

    const findings = selftest(q1);
    expect(findings).toEqual([]);

    for (const q of q1) {
      expect(grade(q, modelAnswer(q)).correct).toBe(true);
    }
  });

  it("enforces dailyNewCap, stage order (adr -> golden-path -> skill), drift priority, and suspension isolation", () => {
    const pack = extractSkillPack(REPO_ROOT);
    const { cards, stageByCardId } = projectSkillPackCards(pack, 1337);
    const progress = new Map<string, CardProgress>();
    const day1 = Date.UTC(2026, 11, 6, 12, 0, 0);

    // Stage order: ADRs come before golden-paths and skills when no principles are present
    const first = selectNextLessonCard(cards, progress, day1, {
      dailyNewCap: 2,
      stageByCardId,
    });
    expect(first.next).not.toBeNull();
    expect(stageByCardId.get(first.next!.card.id)).toBe("adr");
    expect(first.pacing).toEqual({
      dailyNewCap: 2,
      introducedToday: 0,
      remainingNewToday: 2,
      capped: false,
    });

    // Introduce 2 cards with rating 4 (moves to review, due in days) -> hits dailyNewCap = 2
    const c1 = first.next!.card;
    progress.set(c1.id, scheduleReview(createInitialProgress(c1.id, c1.factHash), 4, day1, c1.factHash));
    const second = selectNextLessonCard(cards, progress, day1 + 1000, {
      dailyNewCap: 2,
      stageByCardId,
    });
    expect(second.next).not.toBeNull();
    const c2 = second.next!.card;
    progress.set(c2.id, scheduleReview(createInitialProgress(c2.id, c2.factHash), 4, day1 + 1000, c2.factHash));

    // Third unseen card MUST be blocked by dailyNewCap
    const capped = selectNextLessonCard(cards, progress, day1 + 2000, {
      dailyNewCap: 2,
      stageByCardId,
    });
    expect(capped.next).toBeNull();
    expect(capped.pacing.capped).toBe(true);
    expect(capped.pacing.introducedToday).toBe(2);

    // Drift overrides daily cap: mutating c1's stored factHash pulls c1 immediately
    progress.set(c1.id, { ...progress.get(c1.id)!, factHash: "stale-old-hash" });
    const driftedPick = selectNextLessonCard(cards, progress, day1 + 3000, {
      dailyNewCap: 2,
      stageByCardId,
    });
    expect(driftedPick.next?.card.id).toBe(c1.id);
    expect(driftedPick.next?.drifted).toBe(true);

    // Suspending c1 removes it from scheduling even while drifted
    progress.set(c1.id, { ...progress.get(c1.id)!, suspended: true });
    const afterSuspend = selectNextLessonCard(cards, progress, day1 + 4000, {
      dailyNewCap: 2,
      stageByCardId,
    });
    expect(afterSuspend.next).toBeNull();

    // Next UTC day resets dailyNewCap pacing
    const day2 = day1 + 24 * 60 * 60 * 1000;
    const pacingDay2 = computeLessonPacing(cards, progress, day2, DEFAULT_DAILY_NEW_CAP);
    expect(pacingDay2.introducedToday).toBe(0);
    expect(pacingDay2.remainingNewToday).toBe(DEFAULT_DAILY_NEW_CAP);
    const nextDayPick = selectNextLessonCard(cards, progress, day2, {
      dailyNewCap: 2,
      stageByCardId,
    });
    expect(nextDayPick.next).not.toBeNull();
    expect(nextDayPick.next!.card.id).not.toBe(c1.id);
    expect(nextDayPick.next!.card.id).not.toBe(c2.id);

    // Export TSV and APKG cleanly
    const tsv = exportAnkiTsv(cards.slice(0, 5), "psq::lesson::test");
    expect(tsv).toContain("#deck:psq::lesson::test");
    const apkg = exportAnkiApkg(cards.slice(0, 5), "psq::lesson::test");
    expect(apkg[0]).toBe(0x50);
    expect(apkg[1]).toBe(0x4b);
  });
});
