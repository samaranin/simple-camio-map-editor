# AI contours, PR 1 — implementation plan

**Goal:** accept format v2 and show AI contours on the map without changing the project.
**Spec:** `docs/superpowers/specs/2026-12-17-ai-review-design.md`
**Constraints:** classic scripts, no dependencies, no build step, works from `file://`.

### Task 1: format v2 — `src/ai-exchange.js`, `test/ai-exchange.test.js`

Produces:
- `parse(raw, imageId)` → `{ version: 2, imageId, suggestions }`. Accepts versions 1 and 2.
  Items keep only `label`, `description`, `seed` and either `contour` or `line` + `width`.
- `shape(item, { width, height })` → `null` without a contour, else `{ polygon, problem }` in
  source pixels. `problem` is a message for the user or `''`.
- `prompt(type, language, imageId)` asks for v2.

- [x] Tests: v1 upgrade, both shapes, limits, wrong types, `null`, both shapes at once.
- [x] Tests: scaling, closing point, straight and bent bands, self-intersection, tiny area.
- [x] Implement. Run `node --test test/ai-exchange.test.js`.

### Task 2: preview — `src/ui/ai.js`, `test/e2e/ai.spec.mjs`

- [x] Test: a v2 reply shows the AI contour, color selection replaces it, "Контур від AI"
  returns it, a bad contour shows a reason, the project and undo do not change.
- [x] Draw every contour thin and the selected one as the region preview.
- [x] Run `npx playwright test test/e2e/ai.spec.mjs`.

### Task 3: documents and acceptance

- [x] Update the README format section and `docs/project-handoff.md`.
- [x] Get a one-shot v2 reply for each bundled template. Import it and score the contours.
- [x] Run both suites once on the final code. Open the PR.
