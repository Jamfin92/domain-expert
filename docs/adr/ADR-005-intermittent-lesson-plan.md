# ADR-005: Intermittent Lesson Plans via Artifact-Grounded FSRS Decks

- **Status:** Accepted
- **Date:** 2026-12-06

## Context

Engineering laws (ADRs), golden-path invariants, and reusable workflow skills (`SKILL.md`) fade from memory unless recalled intermittently over time. Integrating them into PSQ must uphold ADR-001 (one FSRS owner) and ADR-002 (zero-model deterministic grading).

## Decision

1. **Artifact extraction first:** `packages/extract/src/skills.ts` deterministically extracts `SKILL.md` skills/principles, `docs/adr/ADR-*.md` laws, and `spec/golden-paths/registry.json` paths into `SkillPack`, each stamped with a content `factHash`.
2. **Deterministic card projection:** `packages/srs/src/lesson.ts` projects `SkillPack` items into failable `choice` and `token` `StudyCard`s using seeded `rng` from `@psq/quiz`, graded exclusively by `@psq/quiz`'s `grade()`.
3. **Intermittent pacing over FSRS-5:** `selectNextLessonCard()` enforces strict priority (`due learning/relearning -> drifted -> due review -> bounded unseen new`) with a configurable `dailyNewCap` (default `3`), stage ordering (`principle -> adr -> golden-path -> skill`), and strict suspension isolation.
4. **Drift re-queuing:** Editing an ADR, `SKILL.md`, or golden-path entry changes its `factHash`, automatically marking reviewed cards drifted and pulling them ahead of regular reviews.
5. **Collision-free storage:** Lesson FSRS progress persists in `${stateDir}/skill-srs/<packId>.json` via `SrsStore({ subdir: "skill-srs" })`, never colliding with `${stateDir}/srs/<repoId>.json`.

## Enforcement

- `spec/tla/SkillsInfographLesson.tla` verifies `GuideAlwaysVerified`, `CardDeterministicFromDoc`, `SuspendedNeverScheduled`, and `DailyNewCapRespected`.
- `packages/srs/test/lesson.test.ts` runs `selftest` over projected lesson cards and verifies pacing, stage order, and `factHash` drift.
