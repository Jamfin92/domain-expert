---
name: psq-plugin-template
description: Reusable template for authoring a domain plugin (SkillPack) on top of psq with a front-door requirement filter skill, concise Layer 1 SKILL.md units, deterministic FSRS cards, and Layer 2 live Socratic drills.
category: workflow
---

# PSQ Plugin Template

Build a reusable domain plugin on top of `psq` by pairing a deterministic requirement filter and front-door `/<domain>-help` skill with concise `SKILL.md` reference units that `psq` extracts into zero-model FSRS-5 study decks and verified guides.

## Plugin layout

Organize each `psq` plugin as a self-contained directory that loads via `PSQ_SKILL_PACKS` or `POST /api/skills/packs`:

- `index.json` and `INDEX.md` tracking all domain topics as `covered` or `pending`, plus queued `gapCandidates`.
- `scripts/topic-index.mjs` exposing `status`, `query "<term>"`, `filter "<requirements>"`, `sync`, and `add-gap`.
- `skills/<domain>-help/SKILL.md` plus `references/recipes.md` as the front-door requirement filter (returns `readyNow`, `expandNext`, `gapMatches`, roles, and one copy-paste prompt without mutating files unasked).
- `skills/<slug>/SKILL.md` units authored strictly for `covered` topics (`500` to `900` words, lead summary `<= 320` chars, pure domain `## Guardrails`, concrete `## Studio Story`, and relative sibling links `../<slug>/SKILL.md`).
- `docs/adr/ADR-*.md` capturing plugin governance laws and coverage loops.

## Requirement filter template statement

Every `psq` plugin exposes one front-door `/<domain>-help` command that accepts plain-language requirements, targets, and constraints:

```text
/<domain>-help I want <target outcome, style, or aesthetic> with <key qualities or defects to fix> at <budget, platform, or runtime target>.
```

When invoked, the filter runs `node scripts/topic-index.mjs filter "<prompt>"` first so it separates `readyNow` (`covered`), `expandNext` (`pending`), and `gapMatches` (`missing`) from live pack state instead of guessing.

## First example plugin: `game-visual-art-psq` (`/art-help`)

Our first `psq` plugin is `game-visual-art-psq` (344 game visual-art topics across 17 domains, 7 studio roles, and 86 deterministic FSRS cards). Its front-door skill `/art-help` applies the template statement directly:

```text
/art-help I want a cozy sunlit Pixar-indie coastal town with chunky silhouettes, warm bounce light, crisp foreground shadows, and readable combat telegraphs at 60 fps in Godot.
```

That query filters the 344-topic index into domain-diverse `readyNow` skills (`silhouette-readability`, `value-hierarchy`, `rim-light`, `global-illumination`, `cascaded-shadow-maps`, `virtual-shadow-maps`, `level-of-detail`, `bloom`), `expandNext` pending candidates (`multi-bounce-indirect-light`, `bounce-card-fill-light`, `pcss`, `screen-space-shadows`), and matching gap candidates (`Stylized & Non-Photorealistic Rendering`).

## Two-layer learning split

- **Layer 1 (Authoring and lookup):** Write pure domain `skills/<slug>/SKILL.md` units that feed `@psq/extract`, `@psq/srs`, `@psq/quiz` `selftest`, and `@psq/interpret` with zero warnings.
- **Layer 2 (Live mastery drills):** Run `/socratic-tutor` at delivery time grounded on a covered `SKILL.md` when the learner asks to be taught, quizzed, or drilled.

## Guardrails

- Never generate empty placeholder `SKILL.md` files for pending topics, because `psq` turns every `SKILL.md` on disk into graded FSRS quiz cards.
- Do not embed Socratic tutoring-loop rules or meta-pedagogy inside domain `SKILL.md` summaries or `## Guardrails`, because `psq` projects those sections into domain cards.
- Never let a front-door `/<domain>-help` skill recommend covered versus pending skills from memory without running the plugin's deterministic `filter` or `query` script first.
- Do not ship a plugin update until `extractSkillPack()` reports `0` warnings and `@psq/quiz` `selftest()` passes with `0` findings.
