# ADR-001: One Canonical Path and One Owner per Concept

- **Status:** Accepted
- **Date:** 2026-12-06

## Context

PSQ spans six packages and five shells (CLI, HTTP server, web UI, desktop, MCP). Duplicate helpers across shells cause silent behavioral drift, divergent defaults, and unguarded bypasses.

## Decision

Every core concept has exactly one canonical owner module. All shells and packages import from that owner and delete duplicate implementations:

1. **Question bank composition:** `packages/quiz/src/bank.ts` (`buildBank`).
2. **Canonical answer computation:** `packages/quiz/src/grade.ts` (`modelAnswer`, `referenceAnswer`, `grade`).
3. **Seeding defaults:** `packages/quiz/src/rng.ts` (`DEFAULT_SEED`) and `packages/quiz/src/sql/seed.ts` (`DEFAULT_ROWS`).
4. **SQLite driver access:** `packages/extract/src/sqlite/driver.ts` (never `import "node:sqlite"` directly).
5. **Atomic JSON persistence:** `apps/server/src/store.ts` (`writeAtomicJson`, `isStoreId`, `tempPathFor`).
6. **Canonical graph digest and walkthrough rendering:** `packages/explain/src/common.ts` (`graphDigestOf`) and `packages/explain/src/walkthrough.ts` (`renderWalkthrough`).
7. **FSRS-5 scheduling:** `packages/srs/src/fsrs.ts` (`scheduleReview`, `previewIntervals`), shared by both repo decks (`srs/`) and skill/lesson decks (`skill-srs/`).
8. **LLM JSON extraction and commentary verification:** `packages/interpret/src/shared.ts` (`extractJsonObject`) and `packages/interpret/src/verify.ts` (`verifyCommentary`).

## Enforcement

- `scripts/check-guards.mjs` rejects direct `node:sqlite` imports, `Math.random()` in `packages/`, duplicate `extractJsonObject` definitions, and raw `renameSync` atomic-store loops outside `apps/server/src/store.ts`.
