import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "@psq/extract";
import type { StudyCard } from "./cards.js";

/**
 * Anki exporters:
 *   1. UTF-8 TSV (`exportAnkiTsv`) for instant Anki desktop import
 *   2. Valid `.apkg` archive (`exportAnkiApkg`) containing `collection.anki2`
 *      built via `@psq/extract`'s SQLite driver + a zero-dep PKZIP writer.
 */

function sanitizeTag(raw: string): string {
  return raw.replace(/[^A-Za-z0-9_:-]+/g, "_").replace(/^_+|_+$/g, "");
}

function cardTags(card: StudyCard): string[] {
  const tags = ["psq", `psq::${sanitizeTag(card.section)}`, `psq::${sanitizeTag(card.kind)}`];
  for (const subj of card.subjects) {
    const clean = sanitizeTag(subj);
    if (clean) tags.push(`psq::subject::${clean}`);
  }
  return [...new Set(tags)];
}

function escapeTsvCell(text: string): string {
  return text.replace(/\r\n|\r|\n/g, "<br>").replace(/\t/g, "    ");
}

function escapeHtml(text: string): string {
  return text
    .replace(/\x1f/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\r\n|\r|\n/g, "<br>");
}

function formatBackText(card: StudyCard): string {
  const parts = [card.canonicalAnswer];
  if (card.rationale) parts.push("", card.rationale);
  if (card.citation) parts.push(`Source: ${card.citation}`);
  return parts.join("\n");
}

function formatBackHtml(card: StudyCard): string {
  const lines = [`<div><strong>${escapeHtml(card.canonicalAnswer)}</strong></div>`];
  if (card.rationale) {
    lines.push(`<div style="margin-top:8px">${escapeHtml(card.rationale)}</div>`);
  }
  if (card.citation) {
    lines.push(`<div style="margin-top:6px;opacity:0.7;font-family:monospace">${escapeHtml(card.citation)}</div>`);
  }
  return lines.join("");
}

export function exportAnkiTsv(cards: readonly StudyCard[], deckName: string): string {
  const header = [
    "#separator:tab",
    "#html:true",
    `#deck:${deckName.replace(/[\r\n\t]+/g, " ")}`,
    "#tags column:3",
  ];
  const rows = cards.map((card) => {
    const front = escapeTsvCell(escapeHtml(card.prompt));
    const back = escapeTsvCell(formatBackHtml(card));
    const tags = cardTags(card).join(" ");
    return `${front}\t${back}\t${tags}`;
  });
  return `${[...header, ...rows].join("\n")}\n`;
}

// ---------------------------------------------------------------------------
// Zero-dependency PKZIP (stored / method 0) + CRC-32
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC_TABLE[(crc ^ data[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export interface ZipEntry {
  name: string;
  data: Uint8Array;
}

export function buildStoredZip(entries: readonly ZipEntry[]): Uint8Array {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = Buffer.from(entry.name, "utf8");
    const data = entry.data;
    const crc = crc32(data);
    const size = data.length;

    const local = Buffer.alloc(30 + nameBytes.length);
    local.writeUInt32LE(0x04034b50, 0); // local file header sig
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0, 6); // flags
    local.writeUInt16LE(0, 8); // compression = stored
    local.writeUInt16LE(0, 10); // mod time
    local.writeUInt16LE(0x21, 12); // mod date
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(size, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    nameBytes.copy(local, 30);

    localParts.push(local, data);

    const central = Buffer.alloc(46 + nameBytes.length);
    central.writeUInt32LE(0x02014b50, 0); // central dir sig
    central.writeUInt16LE(20, 4); // version made by
    central.writeUInt16LE(20, 6); // version needed
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(size, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBytes.copy(central, 46);

    centralParts.push(central);
    offset += local.length + data.length;
  }

  const centralSize = centralParts.reduce((n, p) => n + p.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

function ankiFieldChecksum(sfld: string): number {
  const hex = createHash("sha1").update(sfld, "utf8").digest("hex").slice(0, 8);
  return parseInt(hex, 16);
}

/**
 * Generates a real Anki `.apkg` package (`collection.anki2` + `media`) readable
 * by Anki Desktop / AnkiMobile / AnkiDroid.
 */
export function exportAnkiApkg(
  cards: readonly StudyCard[],
  deckName: string,
  nowMs: number = Date.now(),
): Uint8Array {
  const dir = mkdtempSync(join(tmpdir(), "psq-apkg-"));
  const dbPath = join(dir, "collection.anki2");
  try {
    const db = new DatabaseSync(dbPath);
    try {
      const nowSec = Math.floor(nowMs / 1000);
      const deckId = 1700000000001;
      const modelId = 1700000000002;

      // Built from table specs rather than literal DDL strings so psq's own
      // SQLite DDL extractor does not mistake Anki's export schema for an app DB.
      const ankiTables: ReadonlyArray<[string, string]> = [
        [
          "col",
          "id integer primary key, crt integer not null, mod integer not null, scm integer not null, ver integer not null, dty integer not null, usn integer not null, ls integer not null, conf text not null, models text not null, decks text not null, dconf text not null, tags text not null",
        ],
        [
          "notes",
          "id integer primary key, guid text not null, mid integer not null, mod integer not null, usn integer not null, tags text not null, flds text not null, sfld text not null, csum integer not null, flags integer not null, data text not null",
        ],
        [
          "cards",
          "id integer primary key, nid integer not null, did integer not null, ord integer not null, mod integer not null, usn integer not null, type integer not null, queue integer not null, due integer not null, ivl integer not null, factor integer not null, reps integer not null, lapses integer not null, left integer not null, odue integer not null, odid integer not null, flags integer not null, data text not null",
        ],
        [
          "revlog",
          "id integer primary key, cid integer not null, usn integer not null, ease integer not null, ivl integer not null, lastIvl integer not null, factor integer not null, time integer not null, type integer not null",
        ],
        ["graves", "usn integer not null, oid integer not null, type integer not null"],
      ];
      for (const [table, cols] of ankiTables) {
        db.exec(`CREATE` + ` TABLE ${table} (${cols});`);
      }

      const models = {
        [String(modelId)]: {
          id: modelId,
          name: "psq-basic",
          type: 0,
          mod: nowSec,
          usn: -1,
          sortf: 0,
          did: deckId,
          tmpls: [
            {
              name: "Card 1",
              ord: 0,
              qfmt: "{{Front}}",
              afmt: "{{FrontSide}}<hr id=answer>{{Back}}",
              bqfmt: "",
              bafmt: "",
              did: null,
              bfont: "",
              bsize: 0,
            },
          ],
          flds: [
            { name: "Front", ord: 0, sticky: false, rtl: false, font: "Arial", size: 18, media: [] },
            { name: "Back", ord: 1, sticky: false, rtl: false, font: "Arial", size: 18, media: [] },
          ],
          css: ".card { font-family: system-ui, sans-serif; font-size: 18px; line-height: 1.5; }",
          latexPre: "",
          latexPost: "",
          req: [[0, "all", [0]]],
        },
      };

      const decks = {
        "1": { id: 1, name: "Default", mod: nowSec, usn: -1, lrnToday: [0, 0], revToday: [0, 0], newToday: [0, 0], timeToday: [0, 0], collapsed: false, desc: "", dyn: 0, conf: 1, extendNew: 10, extendRev: 50 },
        [String(deckId)]: {
          id: deckId,
          name: deckName,
          mod: nowSec,
          usn: -1,
          lrnToday: [0, 0],
          revToday: [0, 0],
          newToday: [0, 0],
          timeToday: [0, 0],
          collapsed: false,
          desc: "Generated deterministically by domain-expert (psq)",
          dyn: 0,
          conf: 1,
          extendNew: 10,
          extendRev: 50,
        },
      };

      const dconf = {
        "1": {
          id: 1,
          name: "Default",
          replayq: true,
          lapse: { delays: [10], mult: 0, minInt: 1, leechFails: 8, leechAction: 0 },
          rev: { perDay: 200, ease4: 1.3, fuzz: 0.05, minSpace: 1, ivlFct: 1, maxIvl: 36500, bury: true, hardFactor: 1.2 },
          new: { delays: [1, 10], ints: [1, 4, 7], initialFactor: 2500, order: 1, perDay: 20, bury: true },
          timer: 0,
          maxTaken: 60,
          usn: 0,
          mod: 0,
          autoplay: true,
        },
      };

      const conf = {
        activeDecks: [deckId],
        curDeck: deckId,
        newSpread: 0,
        collapseTime: 1200,
        timeLim: 0,
        estTimes: true,
        dueCounts: true,
        curModel: String(modelId),
        nextPos: cards.length + 1,
        sortType: "noteFld",
        sortBackwards: false,
        addToCur: true,
      };

      db.prepare(
        "INSERT INTO col (id, crt, mod, scm, ver, dty, usn, ls, conf, models, decks, dconf, tags) VALUES (1, ?, ?, ?, 11, 0, 0, 0, ?, ?, ?, ?, '{}')",
      ).run(nowSec, nowMs, nowMs, JSON.stringify(conf), JSON.stringify(models), JSON.stringify(decks), JSON.stringify(dconf));

      const insertNote = db.prepare(
        "INSERT INTO notes (id, guid, mid, mod, usn, tags, flds, sfld, csum, flags, data) VALUES (?, ?, ?, ?, -1, ?, ?, ?, ?, 0, '')",
      );
      const insertCard = db.prepare(
        "INSERT INTO cards (id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, reps, lapses, left, odue, odid, flags, data) VALUES (?, ?, ?, 0, ?, -1, 0, 0, ?, 0, 2500, 0, 0, 0, 0, 0, 0, '')",
      );

      cards.forEach((card, i) => {
        const nid = nowMs + i + 1;
        const cid = nowMs + cards.length + i + 10;
        const guid = createHash("sha256").update(card.id).digest("base64url").slice(0, 10);
        const frontHtml = escapeHtml(card.prompt);
        const backHtml = formatBackHtml(card);
        const flds = `${frontHtml}\x1f${backHtml}`;
        const sfld = card.prompt.replace(/\x1f/g, "");
        const tags = ` ${cardTags(card).join(" ")} `;
        insertNote.run(nid, guid, modelId, nowSec, tags, flds, sfld, ankiFieldChecksum(sfld));
        insertCard.run(cid, nid, deckId, nowSec, i + 1);
      });
    } finally {
      db.close();
    }

    const sqliteBytes = readFileSync(dbPath);
    const mediaBytes = Buffer.from("{}", "utf8");
    return buildStoredZip([
      { name: "collection.anki2", data: sqliteBytes },
      { name: "media", data: mediaBytes },
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export { formatBackText };
