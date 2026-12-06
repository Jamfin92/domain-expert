# ADR-002: Deterministic Grounding and Zero-Model Grading

- **Status:** Accepted
- **Date:** 2026-12-06

## Context

PSQ exists to verify real knowledge of a codebase or engineering specification. A model that both writes and grades answers measures nothing, and a guessed fact invalidates the entire question bank.

## Decision

1. **No model ever grades an answer.** Every question and study card carries deterministic grader inputs (`choice` index, `token` answers + aliases, or `exec` reference SQL). `@psq/quiz` must never import `@psq/interpret`.
2. **Every fact comes from an extracted artifact.** Questions and study cards read strictly from `EntityGraph` or `SkillPack` (which extracts `SKILL.md`, `docs/adr/ADR-*.md`, and `spec/golden-paths/registry.json`).
3. **Every question is failable.** `selftest` proves each question passes with `modelAnswer(q)` and fails under deterministic mutation.
4. **LLM commentary is gated by verification.** `@psq/interpret` drafts must pass `verifyCommentary()` (known citations, provenance honesty, zero-width-stripped anti-slop, length bounds) before entering memory or disk cache.
5. **Graded SQL is strictly read-only.** `refuse()` enforces a positive `SELECT`/`WITH` single-statement allowlist with comment-preserving token separation and NUL rejection, backed by `PRAGMA query_only = ON`, `enableDefensive(true)`, and a `SELECT/READ/FUNCTION` SQLite authorizer.

## Enforcement

- `scripts/check-guards.mjs` forbids `@psq/interpret` imports inside `packages/quiz/`.
- `test/fuzz-boundaries.test.ts` fuzzes SQL sandbox, commentary verifier, path/link extractors, and grading inputs.
- `pnpm selftest` verifies question pass/fail soundness.
