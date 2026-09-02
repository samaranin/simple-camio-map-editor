# Simple CamIO map editor

**Date:** 2026-09-01
**Status:** approved, ready for implementation planning
**Repo:** `simple-camio-map-editor`
**Consumer:** `simple_camio` (sibling repo)

## Problem

Authoring a map for Simple CamIO today is three manual jobs with nothing checking that
they agree.

1. **Paint the zone raster.** Someone opens an image editor and fills each region with a
   specific RGB value. The runtime matches colours **exactly**
   (`src/core/utils.py:color_to_index`), so a stray anti-aliased pixel belongs to no zone.
   Measured on `models/CnapMap/NewCnapColor.png`: 13.65% of pixels are declared zones,
   86.23% are pure white "no zone", and 0.12% are anti-aliasing artefacts along region
   borders. It works only because those artefacts are a one-pixel fringe.
2. **Hand-write the hotspot list.** Each entry repeats the colour from step 1 as an RGB
   triple, plus a description. A typo in a channel silently removes a zone from the map,
   with no error anywhere — the region simply never announces itself.
3. **Get the scale right.** `pixels_per_cm` is a bare number in the JSON with nothing
   tying it to the image (CnapMap: 20.49, for a 47 × 35 cm sheet).

Nothing validates the result. The failure mode is a printed, mounted tactile map where
one region is silent, discovered by a blind user running a finger over it.

Routing is impossible on top of this, for a reason worth stating plainly: **the model has
no geometry and no topology.** A hotspot is `{color, textDescription, audioDescription}`
and nothing else. The 27 zones of the CNAP floor plan are disconnected colour islands in
86% white space, with no corridors, no adjacency, and no "you are here". A future routing
feature needs all of that authored, and no tool exists to author it.

## Goal

A static web page — no server, no build step, no dependencies — that turns a photo or
scan of a map into a complete, validated Simple CamIO model: zones, labels, scale, and a
navigation graph.

## Non-goals

- **Opening the three existing maps** (CnapMap, UkraineMap, Heart). They exist only as
  flat rasters with no polygon data, so editing them would require vectorising colour
  regions back into outlines — a separate piece of work, with stair-stepped contours that
  degrade on every round trip. New maps only.
- **Audio synthesis.** The editor emits `textDescription`; `simple_camio` already turns
  that into speech (`src/tts/`), and `ZoneAudioPlayer` synthesises whatever clips are
  missing on first load. An exported model speaks without shipping a single audio file.
- **The routing engine.** This spec defines the `navigation` schema as a contract and
  authors data against it. Loading it, pathfinding, and spoken guidance are separate
  projects in `simple_camio`.

## Decisions

| Question | Decision | Why |
| --- | --- | --- |
| Server or static? | Static. Open `index.html` from the filesystem. | The tool is used a handful of times per map, often by someone who is not a developer. A build step or a server is a reason for it not to get used. |
| How is the map image loaded? | `<input type="file">` or drag-and-drop | `fetch('./map.png')` is blocked by CORS under `file://`. A user-picked file arrives as a blob URL, which also leaves the canvas untainted so `getImageData` works — that is what makes automatic centroids possible. |
| ES modules? | **No.** Classic `<script src>` with a `CamioEditor.*` global, plus a `module.exports` tail on each logic file. | `<script type="module">` is CORS-blocked under `file://`, so modules and "double-click to run" are mutually exclusive. The tail lets the same files run under `node --test`. The alternatives each break a stated requirement: a bundler adds a build step, a dev server stops it being static, and one big inline file cannot be unit-tested. |
| What is saved between sessions? | A project file, separate from the exported artefacts | Polygons, labels and graph are what a human edits; the flat raster and the model JSON are derived output. Without a project file every later correction restarts from scratch. |
| Where does geometry live? | Pixel coordinates in the image's own coordinate space | The raster is already the geometric source of truth at runtime. `pixels_per_cm` converts to centimetres wherever real distance is needed. |
| Graph shape | Nodes with `xy` coordinates, plus edges | Coordinates are what make both future output modes possible: a finger can be guided along a segment, and a turn angle can be computed. An adjacency-only graph forecloses both. |
| Zone-to-graph link | A node carries the zone's `color`; unlinked nodes are corridor waypoints | One node list, one edge list, no parallel structures to keep in sync. |
| Testing | `node --test` over the pure modules; no browser automation | Node 24 ships a test runner, so the dependency count stays at zero. All logic that can be wrong in an interesting way is pure. |

## Architecture

```
simple-camio-map-editor/
├── index.html                shell: canvas, toolbar, side panel
├── src/
│   ├── geometry.js           polygon area, centroid, point-in-polygon, bbox   PURE
│   ├── palette.js            allocation of distinct zone colours              PURE
│   ├── project.js            project-file model, defaults, migration          PURE
│   ├── graph.js              node/edge model, reachability, validation        PURE
│   ├── validate.js           the pre-export rule set                          PURE
│   ├── export-model.js       project -> simple_camio model JSON               PURE
│   ├── raster.js             project -> RGBA pixel bytes                      PURE
│   └── ui/
│       ├── render.js         draws image, polygons, nodes, edges
│       ├── modes.js          the four editing modes and their input handling
│       └── panel.js          zone list, label fields, settings
└── test/
    └── *.test.js             node --test
```

The load-bearing property: **everything that can be subtly wrong is pure.** Geometry,
colour allocation, the schema, validation, and the model export are all plain functions
over plain data, testable without a DOM. The browser is needed only to draw pixels and
receive clicks. That is what makes a static, build-free web app testable at all.

### The four editing modes

**Zones.** Click places a vertex; closing the ring completes a polygon. A rectangle
shortcut covers the common case on floor plans. Overlap is allowed and resolved by draw
order — the later polygon wins, because that is what the flat raster will show — and the
editor marks overlapping regions visibly rather than letting them pass unnoticed.

**Labels.** A side panel lists every zone with a text field. That text is
`textDescription`, the string a future TTS run turns into speech. A zone with no label
blocks export.

**Calibration.** The user drags a line across a distance they know and types its length in
centimetres, yielding `pixels_per_cm`.

Worth being precise about why this blocks export, because the obvious reason is wrong:
`pixels_per_cm` is read **nowhere** in `simple_camio` today — it sits in all three
existing models as data no code consumes. It matters for the routing project, where edge
cost in metres comes from it. It blocks export because it is the one value that cannot be
recovered afterwards from the files alone: it needs the physical map in hand. Every other
field can be corrected later at a desk.

**Graph.** Zone nodes are seeded automatically from polygon centroids, which removes the
tedious part — 27 nodes on the CNAP plan — and leaves the human placing corridor
waypoints and drawing edges. One node is marked `origin`, the "you are here" spot where
the physical map is mounted.

### Exported artefacts

| File | Role |
| --- | --- |
| `<name>.camio-project.json` | Source of truth. Polygons, labels, graph, calibration. Re-openable. |
| `<name>.png` | Flat zone raster. Dimensions identical to the template image. |
| `<name>.json` | The `simple_camio` model: `hotspots`, `navigation`, and the fields below. |

#### The exported model must be complete

`simple_camio` reads seven fields by subscript, so a missing one is a `KeyError` while the
app starts — not a degraded map, a crash. Verified against the current source:

| Field | Read at | Notes |
| --- | --- | --- |
| `modelType` | `simple_camio.py:66` | Must be exactly `"sift_2d_mediapipe"`; anything else raises `ValueError`. |
| `filename` | zone raster path | The exported PNG. |
| `template_image` | SIFT template | The source map image. |
| `hotspots` | zone list | One entry per polygon. |
| `map_description` | `ZoneAudioPlayer` | Path; the clip may not exist yet. |
| `crickets` | `initialize_system` | Ambient sound path. |
| `heartbeat` | `initialize_system` | Ambient sound path. |

Read defensively with `.get`, so optional: `blipsound`, `welcome_message`,
`goodbye_message`. Also emitted: `name`, `mapDescriptionText` (source text for the
map-level narration), `pixels_per_cm`, and `navigation`.

The ambient and message paths point at audio shared across maps, so the editor offers the
values the existing models use as defaults; the common case needs no input. The narration
clips referenced by `map_description` and each hotspot's `audioDescription` are expected
**not** to exist at export time — `simple_camio` synthesises whatever is missing on first
load.

### Two constraints that will silently break the map if missed

**Channel order.** The model stores **RGB** (`"color": [142, 124, 106]`); OpenCV reads the
raster as **BGR**. Verified against `models/CnapMap/`: the hotspot RGB triple reversed
matches the raster's BGR region. The export code must be explicit about which order it
writes to which artefact. Get it wrong and every zone fails to resolve, with no error
message and no obvious cause.

**Anti-aliasing off.** `ctx.imageSmoothingEnabled = false`, polygon fills with no
smoothing, PNG only — never JPEG. Because the runtime matches colours exactly, a smoothed
edge becomes a band of pixels belonging to no zone. The existing map survives with a
one-pixel fringe; a smoothed export would widen that fringe everywhere.

### The project file

Internal to the editor, so its shape is the implementer's to settle — but it must carry
everything the exports are derived from, since it is the only re-openable artefact:
a schema version, the template image (embedded as a data URI, so a project is one
self-contained file), image dimensions, `pixels_per_cm` with the calibration line that
produced it, and per zone the polygon vertices, label, and allocated colour, plus the
graph nodes, edges and `origin`.

Embedding the image is deliberate: a project referencing an image by path breaks the
moment either file moves, and the person re-opening it months later will not have the
original directory layout.

### The `navigation` schema

This is the contract a future routing project consumes. `xy` is in image pixels; edge
cost is Euclidean pixel distance divided by `pixels_per_cm`.

```json
"navigation": {
  "origin": "entrance",
  "nodes": [
    {"id": "entrance",   "xy": [480, 690], "label": "вхід"},
    {"id": "hall_1",     "xy": [480, 520]},
    {"id": "hall_2",     "xy": [300, 520]},
    {"id": "d_passport", "xy": [255, 500], "zone": [142, 124, 106]}
  ],
  "edges": [
    ["entrance", "hall_1"],
    ["hall_1", "hall_2"],
    ["hall_2", "d_passport"]
  ]
}
```

`id` is unique within the model. `label` is optional and only meaningful on nodes a person
refers to. `zone` is the RGB triple of the hotspot the node stands for; a node without one
is a corridor waypoint. Edges are undirected.

## Validation

Run before export. Blocking rules stop the export; warnings do not.

**Blocking** — each of these produces a map that is broken in a way no one would notice
until it is printed and mounted:

- a zone with no label
- two zones allocated the same colour
- calibration not performed
- a graph node outside the image bounds
- an edge naming a node that does not exist
- no `origin` set

**Warning** — legitimate in some maps, suspicious in most:

- a zone with no graph node (unreachable as a destination)
- nodes not reachable from `origin`
- a polygon of only a few pixels' area

The reachability warning earns its place: it is exactly the defect that would otherwise
surface much later, as a routing engine quietly failing to find a path, with the cause
sitting in data authored weeks earlier.

## Error handling

Every failure the user can cause is reported against the thing they were doing, in the
panel, without losing work: an unreadable image, a project file from a newer schema
version, a polygon that self-intersects, a calibration line of zero length. The editor
never silently discards a polygon or a label. Export is all-or-nothing — a blocked
validation produces no files at all, rather than a partial set that looks usable.

## Testing

`node --test` over the pure modules. The cases that matter are the ones where a plausible
implementation is wrong:

- **geometry**: centroid of a concave polygon (the naive vertex mean is wrong); winding
  order not affecting area sign handling; point-in-polygon on a vertex and on an edge.
- **palette**: allocated colours are distinct, never pure white (the "no zone" value), and
  survive a round trip through 8-bit channels.
- **export-model**: the RGB written into `hotspots` is the reverse of the BGR that will be
  rendered into the raster — pinned in both directions, since this is the failure with no
  symptom.
- **graph**: reachability from `origin`; an edge to a missing node is caught; edge cost
  matches hand-computed centimetres.
- **validate**: every blocking rule fires on a fixture that violates exactly it, and a
  valid project produces no findings.
- **project**: a file written by the current version round-trips unchanged; a file from an
  older schema version loads with its polygons and labels intact; a file from a *newer*
  version is refused with a clear message rather than half-loaded. Migration is where data
  loss is silent, so each supported version gets a committed fixture.

- **raster**: a two-zone fixture rasterises so that each region's colour is exactly what
  was allocated, and **no third colour exists anywhere in the image**. That single
  assertion is what guards the anti-aliasing constraint.

`raster.js` returns RGBA bytes rather than drawing on a canvas, and that is deliberate.
Canvas is unavailable in Node without a native dependency, so a canvas-based exporter
could not be tested at all without breaking the zero-dependency rule. Writing every pixel
ourselves also makes anti-aliasing impossible by construction rather than by remembering
to switch it off: there is no smoothing step to forget. The browser's only job is to wrap
the bytes in an `ImageData`, put them on a canvas, and call `toBlob`.

## Out of scope

- Importing or vectorising the three existing maps.
- Audio synthesis of any kind.
- The routing engine, spoken directions, and finger-following guidance.
- Multi-floor maps and any link between floors.
