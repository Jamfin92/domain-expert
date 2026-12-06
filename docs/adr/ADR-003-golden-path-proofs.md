# ADR-003: Golden Paths Change Only With Passing Proofs

- **Status:** Accepted
- **Date:** 2026-12-06

## Context

Regressions in repo extraction, auth gating, SQL sandboxing, FSRS persistence, MCP walkthroughs, commentary verification, or lesson pacing break core user trust silently when only unit tests run.

## Decision

1. **Single registry:** `spec/golden-paths/registry.json` enumerates every golden user path, its entry points, mutated state, owner files, formal spec, E2E selector, and unit/fuzz test files.
2. **Formal verification with proof of sensitivity:** Every golden path has a TLA+ specification (`spec/tla/<Path>.tla`), a valid config (`*.cfg`) that MUST pass TLC, and a broken config (`*.broken.cfg`) that MUST violate an invariant under TLC.
3. **Drift lock:** `spec/drift-lock.json` pins SHA-256 hashes of every TLA+ spec and its modeled source files. Changing a modeled file without reviewing/updating its spec and re-locking fails CI.
4. **Real write-trace verification:** Tests record real store/DB writes during execution and assert the TLA+ state-machine invariants over the recorded trace (`test/spec-trace.test.ts`).
5. **Path-routed execution:** `scripts/test-affected.mjs` maps changed files to touched golden paths for fast targeted runs, escalating to the full suite when core or guard files change.

## Enforcement

- `pnpm verify:tla` runs TLC on all valid and broken configs.
- `pnpm check:drift` verifies `spec/drift-lock.json`.
- `pnpm test:affected` routes tests by changed files.
