# AGENTS.md — PSQ (`domain-expert`)

Follow this path for every change. Machine-checkable laws live in code (`scripts/check-guards.mjs`, `scripts/verify-tla.mjs`, `scripts/check-drift-lock.mjs`), not prose.

## What Done Looks Like

A change is done only when all of the following pass cleanly with zero bypasses:

1. `pnpm typecheck`
2. `pnpm guards` (ADR-001..004 static rules + registry integrity + drift lock)
3. `pnpm verify:tla` (TLC passes every valid `.cfg` AND fails every `.broken.cfg`)
4. `PSQ_NO_CORPUS=1 pnpm test:affected` (or `PSQ_NO_CORPUS=1 pnpm test` when core/guard files change)
5. `pnpm selftest --repo test/fixtures/mini-efcore && pnpm selftest --repo test/fixtures/mini-node`
6. `pnpm test:e2e` (when UI, server, or golden paths change)

## Golden Path Registry

Canonical source of truth: [`spec/golden-paths/registry.json`](spec/golden-paths/registry.json).

| Path ID | Formal Spec | Primary Owners |
|---|---|---|
| `repo-open-extract` | `spec/tla/RepoOpenExtract.tla` | `apps/server/src/{config,store,workspace}.ts`, `packages/extract/src/*` |
| `quiz-grade-sandbox` | `spec/tla/QuizGradeSandbox.tla` | `packages/quiz/src/{bank,grade,normalize,selftest}.ts`, `packages/quiz/src/sql/*` |
| `srs-study-loop` | `spec/tla/SrsStudyLoop.tla` | `packages/srs/src/{fsrs,cards,export}.ts`, `apps/server/src/srs-store.ts`, `apps/web/src/views/Study.tsx` |
| `explain-walkthrough-mcp` | `spec/tla/ExplainWalkthroughMcp.tla` | `packages/graph/src/*`, `packages/explain/src/*`, `apps/mcp/src/*`, `apps/server/src/packet.ts` |
| `interpret-guide-verify` | `spec/tla/InterpretGuideVerify.tla` | `packages/interpret/src/{shared,deterministic,verify,worker}.ts`, `apps/server/src/interpret-store.ts` |
| `skills-infograph-lesson` | `spec/tla/SkillsInfographLesson.tla` | `packages/schema/src/skills.ts`, `packages/extract/src/skills.ts`, `packages/srs/src/lesson.ts`, `apps/server/src/skill-store.ts`, `apps/web/src/views/{Infographs,SkillLessonPlan}.tsx` |

When modifying any file modeled by a TLA+ spec:
1. Review and update the corresponding `spec/tla/<Spec>.tla`.
2. Run `pnpm verify:tla`.
3. Update the lock with `node scripts/check-drift-lock.mjs --write`.

## Base Laws (ADRs)

- [`docs/adr/ADR-001-one-canonical-path.md`](docs/adr/ADR-001-one-canonical-path.md) — One canonical path and one owner per concept.
- [`docs/adr/ADR-002-deterministic-grounding.md`](docs/adr/ADR-002-deterministic-grounding.md) — Deterministic extraction and zero-model grading.
- [`docs/adr/ADR-003-golden-path-proofs.md`](docs/adr/ADR-003-golden-path-proofs.md) — Golden paths change only with passing formal specs, drift lock, trace tests, and fuzz/E2E proofs.
- [`docs/adr/ADR-004-unbypassable-guards.md`](docs/adr/ADR-004-unbypassable-guards.md) — Unbypassable guards and protected enforcement paths.
- [`docs/adr/ADR-005-intermittent-lesson-plan.md`](docs/adr/ADR-005-intermittent-lesson-plan.md) — Intermittent FSRS lesson plans over extracted `SKILL.md`, ADRs, and golden paths.

## Commands

```bash
pnpm typecheck                                 # root, e2e, web, desktop
pnpm guards                                    # ADR rules + drift lock
pnpm verify:tla                                # TLC on valid + broken configs
PSQ_NO_CORPUS=1 pnpm test:affected             # fast path-routed tests
PSQ_NO_CORPUS=1 pnpm test                      # full hermetic test suite
pnpm selftest --repo test/fixtures/mini-efcore # prove every question passes and fails
pnpm test:e2e                                  # real API, bundle, and browser
```
