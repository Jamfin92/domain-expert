# ADR-004: Unbypassable Guards and Protected Enforcement Paths

- **Status:** Accepted
- **Date:** 2026-12-06

## Context

Guards that agents or contributors can silence with disable comments, skipped tests, or bypass flags fail precisely when pressure is highest.

## Decision

1. **No suppression comments.** `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`, `eslint-disable`, `oxlint-disable`, and `psq-guard-disable` are forbidden across `packages/`, `apps/`, and `scripts/`.
2. **No unconditionally skipped or focused tests.** `.skip(`, `test.skip`, `it.skip`, `describe.skip`, and `.only(` are forbidden across test files. Environment-gated skips (`skipIf`) are permitted only for documented optional host dependencies (optional local checkouts or system Chromium).
3. **No bypass flags.** `--no-verify`, `PSQ_SKIP_GUARDS`, and `SKIP_CI` are forbidden in scripts, package scripts, and CI workflows.
4. **Protected guard paths.** `spec/golden-paths/registry.json`, `spec/drift-lock.json`, `scripts/check-guards.mjs`, `scripts/check-drift-lock.mjs`, `scripts/verify-tla.mjs`, `scripts/test-affected.mjs`, and `.github/workflows/ci.yml` are protected paths; any change to them triggers full-suite + TLC + guard verification in CI.
5. **Actionable errors.** Every guard failure names the offending file/rule and the exact command or edit required to fix it.

## Enforcement

- `pnpm guards` (`scripts/check-guards.mjs`) runs locally and in `.github/workflows/ci.yml`.
