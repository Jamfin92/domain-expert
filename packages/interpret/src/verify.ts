import type { EntityGraph } from "@psq/schema";
import type { VerificationResult } from "./types.js";

/**
 * Deterministic verification harness for LLM-authored commentary (M4).
 *
 * Every candidate string from a local or cloud model passes through this gate
 * BEFORE entering the cache:
 *   1. File citations must exist in `EntityGraph` (no hallucinated paths).
 *   2. `inferred` facts must stay hedged (CLAUDE.md Rule 4 — never claim an
 *      inferred link is an enforced DB constraint).
 *   3. STE & anti-slop gate (banned filler words, max sentence length, char cap).
 */

const BANNED_SLOP = [
  "delve",
  "comprehensive",
  "robust",
  "leverages",
  "leveraging",
  "seamless",
  "seamlessly",
  "holistic",
  "synergy",
  "cutting-edge",
  "tapestry",
  "empower",
  "empowers",
  "game-changer",
  "streamline",
  "streamlines",
] as const;

const UNHEDGED_CONSTRAINT_RE =
  /\b(enforced\s+(?:database\s+|db\s+)?(?:foreign[- ]key|constraint)|strictly\s+enforced\s+fk|strict\s+(?:foreign[- ]key|fk)|(?:foreign[- ]key|fk|constraint)\s+enforced\s+by\s+(?:the\s+)?(?:database|db|sqlite|sql)|guaranteed\s+foreign[- ]key|hard\s+db\s+constraint)\b/i;

const HEDGE_RE =
  /\b(inferred|convention|likely|may\s+not|not\s+enforced|heuristic|apparent|naming)\b/i;

export function collectKnownFiles(graph: EntityGraph): Set<string> {
  const files = new Set<string>();
  for (const e of graph.entities) files.add(e.file);
  for (const s of graph.shapes) files.add(s.file);
  for (const r of graph.routes) {
    files.add(r.file);
    if (r.handler) files.add(r.handler.file);
  }
  for (const c of graph.components) files.add(c.file);
  for (const cc of graph.clientCalls) files.add(cc.file);
  for (const ref of graph.entityRefs ?? []) files.add(ref.file);
  return files;
}

function stripLineSuffix(cite: string): string {
  return cite.replace(/:\d+$/, "");
}

export function verifyCommentary(params: {
  text: string;
  citations: readonly string[];
  knownFiles: ReadonlySet<string>;
  hasInferred: boolean;
  maxChars?: number;
  maxSentenceWords?: number;
}): VerificationResult {
  const reasons: string[] = [];
  const text = params.text.trim();
  const maxChars = params.maxChars ?? 700;
  const maxSentenceWords = params.maxSentenceWords ?? 40;

  if (text.length < 12) {
    reasons.push("Commentary is too short to be useful.");
  }
  if (text.length > maxChars) {
    reasons.push(`Commentary exceeds ${maxChars} characters (${text.length}).`);
  }

  // 1. Grounded file citations
  for (const rawCite of params.citations) {
    const file = stripLineSuffix(rawCite.trim());
    if (file === "") continue;
    if (!params.knownFiles.has(file)) {
      reasons.push(`Unknown file citation not present in EntityGraph: ${rawCite}`);
    }
  }

  // Strip zero-width & soft-hyphen obfuscation before prose checks
  const cleaned = text.replace(/[\u200B-\u200F\u2060\uFEFF\u00AD]/g, "");

  // 2. Provenance honesty (Rule 4)
  if (params.hasInferred) {
    if (UNHEDGED_CONSTRAINT_RE.test(cleaned) && !HEDGE_RE.test(cleaned)) {
      reasons.push("Unhedged claim of an enforced constraint on an inferred fact (Rule 4).");
    }
  }

  // 3. Anti-slop & STE readability gate
  const lower = cleaned.toLowerCase();
  for (const word of BANNED_SLOP) {
    const re = new RegExp(`\\b${word}\\b`, "i");
    if (re.test(lower)) {
      reasons.push(`Banned filler/slop word: "${word}".`);
    }
  }

  const sentences = text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  for (const sentence of sentences) {
    const words = sentence.split(/\s+/).filter(Boolean).length;
    if (words > maxSentenceWords) {
      reasons.push(`Sentence exceeds ${maxSentenceWords} words (${words} words).`);
      break;
    }
  }

  return { ok: reasons.length === 0, reasons };
}
