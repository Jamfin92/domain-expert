---
name: golden-path-lock
description: Lock a codebase's golden user paths with one canonical registry, TLA+ formal specs and broken configs, drift locks, trace tests, path-routed E2E and fuzz tests, core ADRs, unbypassable guards, and a lean AGENTS.md.
category: verify
---

# Golden Path Lock

Lock the codebase's golden user paths so any future change that breaks a critical flow fails CI by itself, while changes outside golden paths stay fast.

## Audit Every Golden Path First

- List every flow that must never break: entry points, mutated state, owner files, and current test coverage.
- Audit each golden path independently before writing fixes so gaps and competing owners surface upfront.
- Register all golden paths in one canonical file (`spec/golden-paths/registry.json`).

## Consolidate to One Core Truth

- Find every duplicate path, helper, or competing source of truth on a golden path and migrate callers onto one owner.
- Delete replaced copies in the same wave so two shells can never silently diverge.
- Never allow competing hashes, defaults, or atomic-write implementations across modules.

## Formally Verify With TLA+ and Drift Locks

- Write one TLA+ state-machine spec (`spec/tla/*.tla`) per golden path and model-check it with TLC.
- Pair every valid `.cfg` with a `.broken.cfg` that MUST violate an invariant, proving the check catches real bugs.
- Lock modeled source files to their spec in `spec/drift-lock.json`; block changes to modeled code without spec review and re-locking.
- Record real database and store writes during tests (`test/spec-trace.test.ts`) and check the recorded trace against spec invariants.

## Test Boundaries and Route by Diff

- Give every golden path an end-to-end test over seeded data and fuzz every untrusted input boundary (SQL, prompt/LLM output, paths, auth headers, normalization, serialization) while proving valid input still passes.
- Route CI tests through `scripts/test-affected.mjs` so unrelated changes stay fast and core/guard changes trigger a full run.

## Guardrails

- Never bypass guards with `@ts-ignore`, `@ts-expect-error`, `eslint-disable`, `.skip`, `.only`, or `--no-verify`.
- Never allow a model to grade deterministic quiz or lesson answers.
- Always state the exact fix command in every guard failure message.
- Keep `AGENTS.md` lean: move every machine-checkable rule out of prose and into executable guards.
