# AI contours and human review

**Date:** 2026-12-17
**Status:** approved
**Scope:** stage Б of `docs/project-handoff.md`, extended with AI contours

## Problem

Exchange format v1 gives only a point (`seed`). The editor grows a contour from that
point by color. A check on the four bundled `simple_camio` templates showed that the points
are good and the contours are not:

- 54 of 70 points landed in a reference zone. The other 16 named objects without a zone.
- At the default tolerance, 24 of 70 points failed with "Забагато вершин".
- Of 54 matched zones, color selection gave 20 usable contours (IoU ≥ 0.5) at its best
  tolerance. Contours drawn by the AI gave 28.

One model answered once per map. AI contours are better, but they are not reliable.
Every contour must be easy to replace.

## Goal

A person imports suggestions, sees their boundaries, corrects them, and accepts or rejects
each one. Only an explicit acceptance creates a zone.

## Decisions

1. **Format v2.** `seed` stays required. `contour`, or `line` with `width`, is optional.
   v1 replies and saved drafts still open.
2. **A bad shape does not lose the suggestion.** Wrong types reject the reply, as in v1.
   A self-intersecting or tiny contour keeps the suggestion and shows the reason.
3. **Accepted zones go below existing zones.** The rasterizer paints later zones on top,
   so a new zone goes to the start of the list. Existing zones keep every pixel. No clipping
   is necessary. Zones accepted from AI in this session stack by size, small ones on top. A
   table stays reachable inside its room in any order of acceptance. After a reload, all saved zones count as
   existing.
4. **Acceptance is blocked** when existing zones cover more than 90% of the contour. This also
   stops duplicates. It is also blocked when the contour hides a zone accepted earlier from AI.
   A smaller overlap shows a warning.
5. **Decisions and corrections live in the undo history**, not in the project file, autosave
   or exports. A zone ID alone cannot link a suggestion to its zone: after an undo, the next
   new zone gets the same ID. An import is an undo step too. If a person deletes an accepted
   zone, its suggestion returns to review.
6. **A saved draft** contains corrected labels, descriptions, points and contours. It does not
   contain decisions. It also leaves out contours with holes or more than 200 points, which format v2
   cannot hold.
7. AI does not create or change routes.

## Format v2

```json
{
  "version": 2,
  "imageId": "5a9301d7",
  "suggestions": [
    { "label": "Рецепція", "description": "", "seed": [0.23, 0.29],
      "contour": [[0.2, 0.25], [0.3, 0.25], [0.3, 0.35], [0.2, 0.35]] },
    { "label": "Вулиця", "seed": [0.6, 0.5],
      "line": [[0.4, 0.5], [0.6, 0.5], [0.8, 0.7]], "width": 0.02 }
  ]
}
```

- All coordinates are 0–1 from the top left corner.
- `contour` has 3–200 points. `line` has 2–100 points.
- `width` is a fraction of the image width, more than 0 and at most 0.5.
- One suggestion has `contour` or `line`, not both. `null` means absent.
- The v1 limits stay: 512 KiB, 100 suggestions, 160 and 2000 characters.

## Delivery

**PR 1 — format and preview.** Prompt, parser, shape conversion, contours on the map. The
preview stays read-only.

**PR 2 — review.** List with the text states "На перевірці", "Підтверджено", "Відхилено".
Editing of label, description, point and contour. Contour from AI, by color or by hand. Accept,
reject, undo.

## Done when

- Import several suggestions, correct one and accept it, reject the second, leave the third.
- Undo removes the zone and returns the suggestion to review. Redo restores both.
- After reopening the project, both exports contain only the accepted zone as new. Existing
  zones keep their pixels, recordings and links. `simple_camio` loads the export.
- v1 replies and drafts work as before.
- A one-shot v2 reply, made only from the PNG and the prompt, imports without manual repair.
  Its contours are scored without padding and the result is reported.

## Not included

Finger padding and contour simplification. Decide after the field test.
