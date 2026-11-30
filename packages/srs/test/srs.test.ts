import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync, extract } from "@psq/extract";
import { buildBank, materialize } from "@psq/quiz";
import {
  createInitialProgress,
  exportAnkiApkg,
  exportAnkiTsv,
  formatInterval,
  isCardDrifted,
  previewIntervals,
  projectStudyCards,
  scheduleReview,
  selectNextCard,
  summarizeDeck,
  type CardProgress,
} from "@psq/srs";

const FIXTURE = resolve(import.meta.dirname, "../../../test/fixtures/mini-efcore");
const T0 = Date.UTC(2026, 10, 30, 12, 0, 0);
const DAY_MS = 86_400_000;

/** Minimal PKZIP reader for stored entries to verify `.apkg` round-trip. */
function readStoredZipEntries(zip: Uint8Array): Map<string, Uint8Array> {
  const buf = Buffer.from(zip);
  const entries = new Map<string, Uint8Array>();
  let offset = 0;
  while (offset + 30 <= buf.length && buf.readUInt32LE(offset) === 0x04034b50) {
    const comp = buf.readUInt16LE(offset + 8);
    expect(comp).toBe(0);
    const size = buf.readUInt32LE(offset + 18);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const name = buf.subarray(offset + 30, offset + 30 + nameLen).toString("utf8");
    const dataStart = offset + 30 + nameLen + extraLen;
    entries.set(name, buf.subarray(dataStart, dataStart + size));
    offset = dataStart + size;
  }
  return entries;
}

describe("FSRS-5 scheduler", () => {
  it("is deterministic and produces strictly increasing intervals across ratings", () => {
    const fresh = createInitialProgress("c1", "hash-1");
    const p1 = previewIntervals(fresh, T0);
    const p2 = previewIntervals(fresh, T0);
    expect(p1).toEqual(p2);
    expect(p1.map((x) => x.label)).toEqual(["Again", "Hard", "Good", "Easy"]);
    expect(p1[0]!.intervalMs).toBeLessThan(p1[1]!.intervalMs);
    expect(p1[1]!.intervalMs).toBeLessThan(p1[2]!.intervalMs);
    expect(p1[2]!.intervalMs).toBeLessThan(p1[3]!.intervalMs);
  });

  it("graduates learning cards to review, grows stability on Good, and increments lapses on Again", () => {
    let prog = createInitialProgress("c1", "hash-1");
    // New -> Learning (Good)
    prog = scheduleReview(prog, 3, T0);
    expect(prog.state).toBe("learning");
    expect(prog.reps).toBe(1);
    expect(prog.lapses).toBe(0);

    // Learning -> Review (Good)
    const t1 = prog.dueAt;
    prog = scheduleReview(prog, 3, t1);
    expect(prog.state).toBe("review");
    expect(prog.dueAt).toBeGreaterThan(t1 + DAY_MS - 1);
    const prevStability = prog.stability;

    // Review -> Review (Good, on time)
    const t2 = prog.dueAt;
    prog = scheduleReview(prog, 3, t2);
    expect(prog.state).toBe("review");
    expect(prog.stability).toBeGreaterThan(prevStability);

    // Review -> Relearning (Again)
    const t3 = prog.dueAt;
    prog = scheduleReview(prog, 1, t3);
    expect(prog.state).toBe("relearning");
    expect(prog.lapses).toBe(1);
  });

  it("formats intervals cleanly across minutes, hours, days, months, and years", () => {
    expect(formatInterval(60_000)).toBe("1m");
    expect(formatInterval(10 * 60_000)).toBe("10m");
    expect(formatInterval(3 * 3_600_000)).toBe("3h");
    expect(formatInterval(7 * DAY_MS)).toBe("7d");
    expect(formatInterval(60 * DAY_MS)).toBe("2mo");
    expect(formatInterval(548 * DAY_MS)).toBe("1.5y");
  });
});

describe("Study cards, drift detection, and queue ordering", () => {
  it("projects deterministic cards from mini-efcore, detects fact drift, and prioritizes due/drifted cards", () => {
    const graph = extract(FIXTURE);
    const seeded = materialize(graph, { seed: 42, rows: 6 });
    try {
      const bank = buildBank(graph, seeded, 42);
      const cards = projectStudyCards(graph, bank);
      expect(cards.length).toBeGreaterThan(5);
      expect(cards.every((c) => c.id.length > 0 && c.factHash.length === 16)).toBe(true);

      const map = new Map<string, CardProgress>();
      // Mark card[0] as reviewed & not due yet, card[1] as drifted (old factHash)
      const c0 = cards[0]!;
      const c1 = cards[1]!;
      const c2 = cards[2]!;
      map.set(c0.id, scheduleReview(createInitialProgress(c0.id, c0.factHash), 4, T0));
      map.set(c1.id, {
        ...scheduleReview(createInitialProgress(c1.id, "stale-old-hash"), 4, T0),
        factHash: "stale-old-hash",
      });
      map.set(c2.id, { ...createInitialProgress(c2.id, c2.factHash), suspended: true });

      expect(isCardDrifted(c1, map.get(c1.id)!)).toBe(true);
      expect(isCardDrifted(c0, map.get(c0.id)!)).toBe(false);

      const summary = summarizeDeck(cards, map, T0 + 1000);
      expect(summary.total).toBe(cards.length);
      expect(summary.drifted).toBe(1);
      expect(summary.suspended).toBe(1);
      expect(summary.due).toBe(1); // c1 is due because it drifted

      // Next card should be the drifted card c1, never suspended c2
      const next = selectNextCard(cards, map, {}, T0 + 1000);
      expect(next?.card.id).toBe(c1.id);
      expect(next?.drifted).toBe(true);
    } finally {
      seeded.db.close();
    }
  });
});

describe("Anki TSV & .apkg export", () => {
  it("exports valid Anki TSV and a SQLite-readable .apkg archive", () => {
    const graph = extract(FIXTURE);
    const seeded = materialize(graph, { seed: 42, rows: 6 });
    try {
      const bank = buildBank(graph, seeded, 42);
      const cards = projectStudyCards(graph, bank).slice(0, 8);

      const tsv = exportAnkiTsv(cards, "mini-efcore");
      expect(tsv).toContain("#separator:tab");
      expect(tsv).toContain("#deck:mini-efcore");
      expect(tsv.trim().split("\n").length).toBe(4 + cards.length);

      const apkg = exportAnkiApkg(cards, "mini-efcore", T0);
      const files = readStoredZipEntries(apkg);
      expect(files.has("collection.anki2")).toBe(true);
      expect(Buffer.from(files.get("media")!).toString("utf8")).toBe("{}");

      // Open extracted collection.anki2 in SQLite to prove structural validity
      const tmp = mkdtempSync(join(tmpdir(), "psq-apkg-verify-"));
      try {
        const dbPath = join(tmp, "collection.anki2");
        writeFileSync(dbPath, files.get("collection.anki2")!);
        const db = new DatabaseSync(dbPath, { readOnly: true });
        try {
          const noteCount = db.prepare("SELECT COUNT(*) as n FROM notes").get() as { n: number };
          const cardCount = db.prepare("SELECT COUNT(*) as n FROM cards").get() as { n: number };
          const col = db.prepare("SELECT decks FROM col WHERE id = 1").get() as { decks: string };
          expect(noteCount.n).toBe(cards.length);
          expect(cardCount.n).toBe(cards.length);
          expect(col.decks).toContain("mini-efcore");
        } finally {
          db.close();
        }
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    } finally {
      seeded.db.close();
    }
  });
});
