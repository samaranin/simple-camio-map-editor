# Simple CamIO Map Editor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A static web page that turns a photo of a map into a complete, validated Simple CamIO model — zones, labels, scale, and a navigation graph — with no server, no build step, and no dependencies.

**Architecture:** Every piece of logic that can be subtly wrong lives in a pure module under `src/`, written as a classic script with a `module.exports` tail so the same file runs in a `file://` browser and under `node --test`. The browser is needed only to draw pixels and receive clicks. Rasterisation writes RGBA bytes directly rather than filling a canvas, which makes anti-aliasing impossible by construction and the exporter testable in Node.

**Tech Stack:** Vanilla JavaScript (ES2020 syntax, classic scripts — **not** ES modules), HTML canvas, `node --test` (Node 24). Zero runtime and zero build dependencies.

## Global Constraints

- Spec: `docs/superpowers/specs/2026-09-01-map-editor-design.md`. Read it before starting.
- Branch: `spec/map-editor`. One commit per task. Do not merge to `master`.
- **No dependencies, ever.** No `npm install`, no bundler, no framework, no polyfill. `package.json` exists only to alias the test command and must have **no** `dependencies` or `devDependencies` field.
- **`package.json` must NOT contain `"type": "module"`.** Test files are CommonJS and use `require`.
- **No ES modules anywhere.** No `import`/`export` statements, no `<script type="module">`. Every `src/*.js` file uses the wrapper from Task 1 verbatim. This is what lets `index.html` be opened by double-click: `type="module"` is CORS-blocked under `file://`.
- The page must work when opened directly as a `file://` URL. Never `fetch()` a local path; the user supplies files through `<input type="file">` or drag-and-drop.
- Run tests with **`node --test`**, with no path argument, from the repo root. Do **not**
  write `node --test test/`: this Node build (v24.18.0) rejects a bare directory
  positional and tries to `require()` it as an entry script, reporting a failure that has
  nothing to do with your code. A single explicit file (`node --test test/geometry.test.js`)
  and a quoted glob (`node --test 'test/*.test.js'`) both work. Every task's tests must
  pass, and so must every earlier task's.
- The model stores colours as **RGB**; OpenCV reads the exported raster as **BGR**. Any code touching either artefact states which order it is in.
- Never anti-alias a zone fill. `raster.js` writes bytes; nothing calls a canvas fill for zone geometry.
- Pure zone colour `[255, 255, 255]` is reserved: it means "no zone". Never allocate it.
- Do not add a `Co-Authored-By` trailer to any commit message.
- Never use `git checkout --` or `git restore` on a file holding uncommitted work; `cp` it aside first.

## File Structure

| File | Responsibility |
| --- | --- |
| `index.html` | Shell: toolbar, canvas, side panel. Loads every `src` script in order. |
| `src/geometry.js` | Polygon signed area, true centroid, point-in-polygon, bounds. |
| `src/palette.js` | Allocation of distinct zone colours that are never white. |
| `src/project.js` | Project-file shape, defaults, serialise/deserialise, version migration. |
| `src/graph.js` | Node/edge helpers: zone-node seeding, edge cost, reachability, dangling edges. |
| `src/validate.js` | The pre-export rule set, split into blocking and warning findings. |
| `src/export-model.js` | Project → the `simple_camio` model object. |
| `src/raster.js` | Project → RGBA bytes for the flat zone image. |
| `src/ui/render.js` | Draws the image, polygons, nodes, edges, and the calibration line. |
| `src/ui/modes.js` | The four editing modes and their pointer/key handling. |
| `src/ui/panel.js` | Zone list, label fields, settings, validation display, export buttons. |
| `test/*.test.js` | `node --test` over the pure modules. |

---

### Task 1: Scaffolding, the module pattern, and `geometry.js`

This task fixes the pattern every later module copies, so get it exactly right.

**Files:**
- Create: `package.json`, `.gitignore`, `src/geometry.js`, `test/geometry.test.js`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - The module wrapper every `src/*.js` file uses.
  - `CamioEditor.geometry` in the browser / `require('../src/geometry.js')` in Node, exposing:
    - `signedArea(polygon) -> number` — positive for counter-clockwise winding.
    - `area(polygon) -> number` — absolute area.
    - `centroid(polygon) -> [x, y]` — the true polygon centroid, not the vertex mean.
    - `pointInPolygon(point, polygon) -> boolean`
    - `bounds(polygon) -> {minX, minY, maxX, maxY}`
    - `isSimple(polygon) -> boolean` — false when any two non-adjacent edges cross.
  - A `polygon` is an array of `[x, y]` pairs, implicitly closed (no repeated last point).

- [ ] **Step 1: Create `package.json`**

```json
{
  "name": "simple-camio-map-editor",
  "version": "0.1.0",
  "private": true,
  "description": "Static editor that authors Simple CamIO map models",
  "scripts": {
    "test": "node --test"
  }
}
```

No `dependencies`, no `devDependencies`, and deliberately no `"type": "module"` — the
test files are CommonJS so they can `require` the same source the browser loads as a
classic script.

- [ ] **Step 2: Create `.gitignore`**

```
node_modules/
*.log
.DS_Store
```

- [ ] **Step 3: Write the failing test**

Create `test/geometry.test.js`:

```js
'use strict';

const test = require('node:test');
const assert = require('node:assert');

const geometry = require('../src/geometry.js');

// An L-shape. Its true centroid differs from the mean of its vertices, which is
// the whole reason this module exists rather than a one-line average.
const L_SHAPE = [[0, 0], [4, 0], [4, 1], [1, 1], [1, 4], [0, 4]];
const SQUARE = [[0, 0], [10, 0], [10, 10], [0, 10]];

test('area of a square', () => {
  assert.strictEqual(geometry.area(SQUARE), 100);
});

test('signed area is positive for counter-clockwise winding', () => {
  assert.ok(geometry.signedArea(SQUARE) > 0);
});

test('signed area flips sign with winding, area does not', () => {
  const reversed = SQUARE.slice().reverse();

  assert.ok(geometry.signedArea(reversed) < 0);
  assert.strictEqual(geometry.area(reversed), 100);
});

test('centroid of a square is its middle', () => {
  const [x, y] = geometry.centroid(SQUARE);

  assert.strictEqual(x, 5);
  assert.strictEqual(y, 5);
});

test('centroid of a concave polygon is not the vertex mean', () => {
  const [x, y] = geometry.centroid(L_SHAPE);

  // Two rectangles: 4x1 at (2,0.5) and 1x3 at (0.5,2.5), total area 7.
  // (4*2 + 3*0.5)/7 = 9.5/7 = 1.3571...
  assert.ok(Math.abs(x - 9.5 / 7) < 1e-9, `x was ${x}`);
  assert.ok(Math.abs(y - 9.5 / 7) < 1e-9, `y was ${y}`);

  // The naive implementation would give 10/6 = 1.6667. Pin that it does not.
  assert.ok(Math.abs(x - 10 / 6) > 0.2, 'centroid looks like the vertex mean');
});

test('centroid of a degenerate zero-area polygon falls back to the bounds centre', () => {
  const line = [[0, 0], [10, 0], [5, 0]];

  const [x, y] = geometry.centroid(line);

  assert.strictEqual(x, 5);
  assert.strictEqual(y, 0);
});

test('point inside and outside a square', () => {
  assert.strictEqual(geometry.pointInPolygon([5, 5], SQUARE), true);
  assert.strictEqual(geometry.pointInPolygon([15, 5], SQUARE), false);
});

test('point in the notch of an L-shape is outside it', () => {
  assert.strictEqual(geometry.pointInPolygon([3, 3], L_SHAPE), false);
  assert.strictEqual(geometry.pointInPolygon([0.5, 3], L_SHAPE), true);
});

test('the edge rule is half-open, so adjacent polygons neither gap nor overlap', () => {
  const left = [[0, 0], [5, 0], [5, 10], [0, 10]];
  const right = [[5, 0], [10, 0], [10, 10], [5, 10]];

  const inLeft = geometry.pointInPolygon([5, 5], left);
  const inRight = geometry.pointInPolygon([5, 5], right);

  assert.notStrictEqual(inLeft, inRight, 'shared boundary claimed by both or neither');
});

test('bounds of an L-shape', () => {
  assert.deepStrictEqual(geometry.bounds(L_SHAPE), {
    minX: 0, minY: 0, maxX: 4, maxY: 4,
  });
});

test('a square and an L-shape are simple polygons', () => {
  assert.strictEqual(geometry.isSimple(SQUARE), true);
  assert.strictEqual(geometry.isSimple(L_SHAPE), true);
});

test('a bowtie is not simple', () => {
  // Drawn by clicking the four corners in the wrong order - an easy slip, and
  // the even-odd fill rule would punch a hole through the middle of the zone.
  const bowtie = [[0, 0], [10, 10], [10, 0], [0, 10]];

  assert.strictEqual(geometry.isSimple(bowtie), false);
});

test('a triangle is simple, and adjacent edges sharing a vertex do not count', () => {
  assert.strictEqual(geometry.isSimple([[0, 0], [10, 0], [5, 8]]), true);
});
```

- [ ] **Step 4: Run test to verify it fails**

Run: `node --test`
Expected: FAIL — `Cannot find module '../src/geometry.js'`.

- [ ] **Step 5: Write `src/geometry.js`**

```js
;(function (global) {
  'use strict';

  /**
   * Shoelace sum. Positive for counter-clockwise winding in a y-down raster
   * coordinate system, negative for clockwise.
   */
  function signedArea(polygon) {
    let sum = 0;
    for (let i = 0; i < polygon.length; i += 1) {
      const [x1, y1] = polygon[i];
      const [x2, y2] = polygon[(i + 1) % polygon.length];
      sum += x1 * y2 - x2 * y1;
    }
    return sum / 2;
  }

  function area(polygon) {
    return Math.abs(signedArea(polygon));
  }

  function bounds(polygon) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x, y] of polygon) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
    return { minX, minY, maxX, maxY };
  }

  /**
   * The true area-weighted centroid, not the mean of the vertices - for a
   * concave shape those differ, and the vertex mean can even fall outside the
   * polygon. A zero-area polygon has no centroid, so fall back to the middle of
   * its bounding box rather than dividing by zero.
   */
  function centroid(polygon) {
    const a = signedArea(polygon);
    if (a === 0) {
      const b = bounds(polygon);
      return [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2];
    }

    let cx = 0;
    let cy = 0;
    for (let i = 0; i < polygon.length; i += 1) {
      const [x1, y1] = polygon[i];
      const [x2, y2] = polygon[(i + 1) % polygon.length];
      const cross = x1 * y2 - x2 * y1;
      cx += (x1 + x2) * cross;
      cy += (y1 + y2) * cross;
    }

    return [cx / (6 * a), cy / (6 * a)];
  }

  /**
   * Ray casting with a half-open edge rule: an edge counts when it straddles
   * the test row on one side only. Adjacent polygons sharing a border therefore
   * claim each boundary pixel exactly once, which is what keeps the rasteriser
   * from leaving seams or overlaps between neighbouring zones.
   */
  function pointInPolygon(point, polygon) {
    const [x, y] = point;
    let inside = false;

    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
      const [xi, yi] = polygon[i];
      const [xj, yj] = polygon[j];

      if ((yi > y) !== (yj > y)) {
        const crossX = xj + ((y - yj) / (yi - yj)) * (xi - xj);
        if (x < crossX) inside = !inside;
      }
    }

    return inside;
  }

  /** Orientation of c relative to the directed line a->b. */
  function cross(a, b, c) {
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  }

  function segmentsIntersect(p1, p2, p3, p4) {
    const d1 = cross(p3, p4, p1);
    const d2 = cross(p3, p4, p2);
    const d3 = cross(p1, p2, p3);
    const d4 = cross(p1, p2, p4);
    return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0));
  }

  /**
   * True when no two non-adjacent edges cross.
   *
   * A self-intersecting zone is easy to draw by accident - click four corners in
   * the wrong order and you get a bowtie - and the rasteriser's even-odd rule
   * would punch a hole through it. A hole reads as "no zone", which is a dead
   * spot under a finger, so the validator blocks on this.
   */
  function isSimple(polygon) {
    const n = polygon.length;
    if (n < 4) return true;

    for (let i = 0; i < n; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        if (j === i + 1) continue;              // edges sharing a vertex
        if (i === 0 && j === n - 1) continue;    // the closing edge meets the first

        const crossed = segmentsIntersect(
          polygon[i], polygon[(i + 1) % n],
          polygon[j], polygon[(j + 1) % n],
        );
        if (crossed) return false;
      }
    }

    return true;
  }

  const api = { signedArea, area, bounds, centroid, pointInPolygon, isSimple };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    (global.CamioEditor = global.CamioEditor || {}).geometry = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
```

**Every later `src/*.js` file copies this wrapper**, changing only the function bodies and
the `.geometry` property name at the end.

- [ ] **Step 6: Run test to verify it passes**

Run: `node --test`
Expected: PASS, 13 tests.

- [ ] **Step 7: Verify the browser half of the wrapper works**

Run:

```bash
node -e "
global.window = global;
require('./src/geometry.js');
console.log('browser branch attaches:', typeof globalThis.CamioEditor);
"
```

Expected: prints `browser branch attaches: undefined` — because in Node the
`module.exports` branch is taken, which is correct. The browser branch is exercised for
real in Task 8, when `index.html` first loads the script.

- [ ] **Step 8: Commit**

```bash
git add package.json .gitignore src/geometry.js test/geometry.test.js
git commit -m "feat: polygon geometry, and the module pattern the rest will copy

Classic script with a module.exports tail, so one file serves both a
file:// browser and node --test. ES modules would have forced a build step
or a dev server, and the page has to open by double-click.

centroid() is area-weighted rather than the mean of the vertices; for a
concave zone those differ, and the mean can land outside the polygon."
```

---

### Task 2: `palette.js` — distinct zone colours

**Files:**
- Create: `src/palette.js`, `test/palette.test.js`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `colorForIndex(index) -> [r, g, b]` — deterministic, integers 0-255, never white.
  - `allocate(usedColors) -> [r, g, b]` — the first `colorForIndex` value not present in `usedColors`. `usedColors` is an array of `[r, g, b]` triples.

- [ ] **Step 1: Write the failing test**

Create `test/palette.test.js`:

```js
'use strict';

const test = require('node:test');
const assert = require('node:assert');

const palette = require('../src/palette.js');

test('a colour is three integers in 0..255', () => {
  const color = palette.colorForIndex(0);

  assert.strictEqual(color.length, 3);
  for (const channel of color) {
    assert.ok(Number.isInteger(channel), `${channel} is not an integer`);
    assert.ok(channel >= 0 && channel <= 255, `${channel} out of range`);
  }
});

test('colorForIndex is deterministic', () => {
  assert.deepStrictEqual(palette.colorForIndex(7), palette.colorForIndex(7));
});

test('the first 64 colours are all distinct', () => {
  const seen = new Set();
  for (let i = 0; i < 64; i += 1) {
    seen.add(palette.colorForIndex(i).join(','));
  }

  assert.strictEqual(seen.size, 64);
});

test('white is never produced, because white means "no zone"', () => {
  for (let i = 0; i < 256; i += 1) {
    assert.notDeepStrictEqual(palette.colorForIndex(i), [255, 255, 255]);
  }
});

test('allocate skips colours already in use', () => {
  const first = palette.colorForIndex(0);
  const second = palette.colorForIndex(1);

  assert.deepStrictEqual(palette.allocate([]), first);
  assert.deepStrictEqual(palette.allocate([first]), second);
});

test('allocate treats the used list as a set, not a sequence', () => {
  const first = palette.colorForIndex(0);
  const third = palette.colorForIndex(2);

  const got = palette.allocate([third, first]);

  assert.deepStrictEqual(got, palette.colorForIndex(1));
});

test('a colour survives a round trip through 8-bit channels', () => {
  // The exported PNG stores one byte per channel. A colour that changed on the
  // way out would never match its hotspot entry again.
  for (let i = 0; i < 64; i += 1) {
    const color = palette.colorForIndex(i);
    const roundTripped = Array.from(new Uint8ClampedArray(color));

    assert.deepStrictEqual(roundTripped, color);
  }
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/palette.test.js`
Expected: FAIL — `Cannot find module '../src/palette.js'`.

- [ ] **Step 3: Write `src/palette.js`**

```js
;(function (global) {
  'use strict';

  // Golden-angle hue stepping: consecutive zones land far apart on the colour
  // wheel, so a human proof-reading the exported raster can tell neighbouring
  // regions apart. Value is capped below 1 so no channel can reach 255 on all
  // three at once - pure white is reserved for "no zone".
  const GOLDEN_ANGLE = 137.508;
  const SATURATION = 0.65;
  const VALUE = 0.85;

  function hsvToRgb(h, s, v) {
    const c = v * s;
    const hp = (h % 360) / 60;
    const x = c * (1 - Math.abs((hp % 2) - 1));
    const m = v - c;

    let rgb;
    if (hp < 1) rgb = [c, x, 0];
    else if (hp < 2) rgb = [x, c, 0];
    else if (hp < 3) rgb = [0, c, x];
    else if (hp < 4) rgb = [0, x, c];
    else if (hp < 5) rgb = [x, 0, c];
    else rgb = [c, 0, x];

    return rgb.map((channel) => Math.round((channel + m) * 255));
  }

  function colorForIndex(index) {
    return hsvToRgb((index * GOLDEN_ANGLE) % 360, SATURATION, VALUE);
  }

  function allocate(usedColors) {
    const taken = new Set(usedColors.map((c) => c.join(',')));

    for (let i = 0; i < 4096; i += 1) {
      const candidate = colorForIndex(i);
      if (!taken.has(candidate.join(','))) return candidate;
    }

    throw new Error('palette exhausted: could not find an unused colour');
  }

  const api = { colorForIndex, allocate };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    (global.CamioEditor = global.CamioEditor || {}).palette = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test`
Expected: PASS, 20 tests (13 + 7).

- [ ] **Step 5: Commit**

```bash
git add src/palette.js test/palette.test.js
git commit -m "feat: allocate distinct zone colours that are never white

Golden-angle hue stepping keeps neighbouring zones visually apart for
whoever proof-reads the raster. Value is capped so no colour can come out
pure white, which the runtime reads as 'no zone'."
```

---

### Task 3: `project.js` — the project file

**Files:**
- Create: `src/project.js`, `test/project.test.js`, `test/fixtures/project-v1.json`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `SCHEMA_VERSION` — currently `1`.
  - `create({name, imageDataUrl, width, height}) -> project`
  - `serialize(project) -> object` — plain data, ready for `JSON.stringify`.
  - `deserialize(object) -> project` — migrates older versions; throws on a newer one.
  - `DEFAULT_AUDIO` — the shared audio paths used as defaults.
  - The project shape, which every later task reads:

```js
{
  schemaVersion: 1,
  name: '',
  image: { dataUrl: '', width: 0, height: 0 },
  calibration: null,          // or { line: [[x1,y1],[x2,y2]], centimetres: 40, pixelsPerCm: 20.49 }
  zones: [],                  // { id, label, color: [r,g,b], polygon: [[x,y], ...] }
  graph: { origin: null, nodes: [], edges: [] },
  audio: { ...DEFAULT_AUDIO },
}
```

- [ ] **Step 1: Write the fixture**

Create `test/fixtures/project-v1.json` — a minimal but complete v1 project, so a future
migration has something concrete to be tested against:

```json
{
  "schemaVersion": 1,
  "name": "Fixture",
  "image": { "dataUrl": "data:image/png;base64,iVBORw0KGgo=", "width": 100, "height": 80 },
  "calibration": { "line": [[10, 10], [60, 10]], "centimetres": 25, "pixelsPerCm": 2 },
  "zones": [
    { "id": "zone-1", "label": "Перша зона", "color": [217, 76, 76],
      "polygon": [[0, 0], [40, 0], [40, 30], [0, 30]] }
  ],
  "graph": {
    "origin": "entrance",
    "nodes": [
      { "id": "entrance", "xy": [50, 70], "label": "вхід" },
      { "id": "zone-1-node", "xy": [20, 15], "zone": [217, 76, 76] }
    ],
    "edges": [["entrance", "zone-1-node"]]
  },
  "audio": {
    "blipsound": "models/shared/blip.wav",
    "welcomeMessage": "models/shared/welcome.wav",
    "goodbyeMessage": "models/shared/goodbye.wav",
    "heartbeat": "models/shared/heartbeat.wav",
    "crickets": "models/shared/crickets.wav",
    "mapDescription": "audio/tts/map-description.wav",
    "mapDescriptionText": "Опис карти"
  }
}
```

- [ ] **Step 2: Write the failing test**

Create `test/project.test.js`:

```js
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const project = require('../src/project.js');

const FIXTURE = path.join(__dirname, 'fixtures', 'project-v1.json');

function readFixture() {
  return JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
}

test('create returns an empty project at the current schema version', () => {
  const p = project.create({
    name: 'Test', imageDataUrl: 'data:image/png;base64,AAAA', width: 640, height: 480,
  });

  assert.strictEqual(p.schemaVersion, project.SCHEMA_VERSION);
  assert.strictEqual(p.name, 'Test');
  assert.strictEqual(p.image.width, 640);
  assert.strictEqual(p.calibration, null);
  assert.deepStrictEqual(p.zones, []);
  assert.strictEqual(p.graph.origin, null);
});

test('create fills the shared audio defaults', () => {
  const p = project.create({
    name: '', imageDataUrl: '', width: 1, height: 1,
  });

  assert.deepStrictEqual(p.audio, project.DEFAULT_AUDIO);
});

test('a project round-trips through serialize and deserialize unchanged', () => {
  const original = readFixture();

  const roundTripped = project.serialize(project.deserialize(original));

  assert.deepStrictEqual(roundTripped, original);
});

test('deserialize keeps polygons and labels intact', () => {
  const p = project.deserialize(readFixture());

  assert.strictEqual(p.zones.length, 1);
  assert.strictEqual(p.zones[0].label, 'Перша зона');
  assert.deepStrictEqual(p.zones[0].polygon, [[0, 0], [40, 0], [40, 30], [0, 30]]);
});

test('a file from a newer schema version is refused, not half-loaded', () => {
  const tooNew = Object.assign(readFixture(), {
    schemaVersion: project.SCHEMA_VERSION + 1,
  });

  assert.throws(
    () => project.deserialize(tooNew),
    /newer/i,
    'a newer file must be refused with a message naming the version problem',
  );
});

test('a file with no schema version is refused', () => {
  const noVersion = readFixture();
  delete noVersion.schemaVersion;

  assert.throws(() => project.deserialize(noVersion), /version/i);
});

test('deserialize fills a missing audio block with defaults rather than crashing', () => {
  const noAudio = readFixture();
  delete noAudio.audio;

  const p = project.deserialize(noAudio);

  assert.deepStrictEqual(p.audio, project.DEFAULT_AUDIO);
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `node --test test/project.test.js`
Expected: FAIL — `Cannot find module '../src/project.js'`.

- [ ] **Step 4: Write `src/project.js`**

```js
;(function (global) {
  'use strict';

  const SCHEMA_VERSION = 1;

  // Paths to audio shared across every map. The editor never creates these
  // files; it only records where simple_camio should look for them.
  const DEFAULT_AUDIO = Object.freeze({
    blipsound: 'models/shared/blip.wav',
    welcomeMessage: 'models/shared/welcome.wav',
    goodbyeMessage: 'models/shared/goodbye.wav',
    heartbeat: 'models/shared/heartbeat.wav',
    crickets: 'models/shared/crickets.wav',
    mapDescription: 'audio/tts/map-description.wav',
    mapDescriptionText: '',
  });

  function create({ name, imageDataUrl, width, height }) {
    return {
      schemaVersion: SCHEMA_VERSION,
      name: name || '',
      image: { dataUrl: imageDataUrl || '', width: width || 0, height: height || 0 },
      calibration: null,
      zones: [],
      graph: { origin: null, nodes: [], edges: [] },
      audio: Object.assign({}, DEFAULT_AUDIO),
    };
  }

  function serialize(project) {
    return {
      schemaVersion: project.schemaVersion,
      name: project.name,
      image: project.image,
      calibration: project.calibration,
      zones: project.zones,
      graph: project.graph,
      audio: project.audio,
    };
  }

  function deserialize(raw) {
    if (typeof raw !== 'object' || raw === null) {
      throw new Error('not a project file: expected an object');
    }

    const version = raw.schemaVersion;
    if (typeof version !== 'number') {
      throw new Error('not a project file: no schemaVersion');
    }
    if (version > SCHEMA_VERSION) {
      throw new Error(
        `project was written by a newer editor (schema ${version}, this build reads ${SCHEMA_VERSION})`,
      );
    }

    // Only version 1 exists so far. When version 2 arrives, migrate here in
    // ascending order, one step per version, and add a fixture per version to
    // test/fixtures/ - migration is where data loss is silent.
    return {
      schemaVersion: SCHEMA_VERSION,
      name: raw.name || '',
      image: raw.image || { dataUrl: '', width: 0, height: 0 },
      calibration: raw.calibration || null,
      zones: raw.zones || [],
      graph: raw.graph || { origin: null, nodes: [], edges: [] },
      audio: Object.assign({}, DEFAULT_AUDIO, raw.audio || {}),
    };
  }

  const api = { SCHEMA_VERSION, DEFAULT_AUDIO, create, serialize, deserialize };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    (global.CamioEditor = global.CamioEditor || {}).project = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
```

- [ ] **Step 5: Run test to verify it passes**

Run: `node --test`
Expected: PASS, 27 tests (20 + 7).

If the round-trip test fails, the cause is almost certainly `serialize` reordering keys or
`deserialize` inserting a default the fixture does not have. Fix the code, not the
fixture — the fixture is the contract.

- [ ] **Step 6: Commit**

```bash
git add src/project.js test/project.test.js test/fixtures/project-v1.json
git commit -m "feat: the project file, with versioning from the first commit

Polygons, labels, calibration and graph are what a human edits; the raster
and the model JSON are derived. Without this file every later correction to
a map would restart from scratch.

A newer schema version is refused rather than half-loaded, and each
supported version gets a committed fixture, because migration is where data
loss happens silently."
```

---

### Task 4: `graph.js` — nodes, edges, reachability

**Files:**
- Create: `src/graph.js`, `test/graph.test.js`

**Interfaces:**
- Consumes: `geometry.centroid` (Task 1).
- Produces:
  - `seedZoneNodes(zones) -> node[]` — one node per zone at its polygon centroid, `id` = `<zone.id>-node`, carrying `zone: zone.color`. Coordinates are rounded to integers.
  - `edgeCostCm(nodeA, nodeB, pixelsPerCm) -> number`
  - `reachableFrom(graph, originId) -> Set<string>`
  - `danglingEdges(graph) -> [[a, b], ...]` — edges naming a node that does not exist.
  - `nodeById(graph, id) -> node | undefined`

- [ ] **Step 1: Write the failing test**

Create `test/graph.test.js`:

```js
'use strict';

const test = require('node:test');
const assert = require('node:assert');

const graph = require('../src/graph.js');

const ZONES = [
  { id: 'zone-1', label: 'A', color: [10, 20, 30],
    polygon: [[0, 0], [10, 0], [10, 10], [0, 10]] },
  { id: 'zone-2', label: 'B', color: [40, 50, 60],
    polygon: [[20, 20], [30, 20], [30, 30], [20, 30]] },
];

function makeGraph() {
  return {
    origin: 'a',
    nodes: [
      { id: 'a', xy: [0, 0] },
      { id: 'b', xy: [30, 40] },
      { id: 'c', xy: [60, 80] },
      { id: 'island', xy: [100, 100] },
    ],
    edges: [['a', 'b'], ['b', 'c']],
  };
}

test('seedZoneNodes places one node per zone at its centroid', () => {
  const nodes = graph.seedZoneNodes(ZONES);

  assert.strictEqual(nodes.length, 2);
  assert.deepStrictEqual(nodes[0].xy, [5, 5]);
  assert.deepStrictEqual(nodes[1].xy, [25, 25]);
});

test('a seeded node carries its zone colour and a derived id', () => {
  const [first] = graph.seedZoneNodes(ZONES);

  assert.strictEqual(first.id, 'zone-1-node');
  assert.deepStrictEqual(first.zone, [10, 20, 30]);
});

test('seeded coordinates are integers, since they index pixels', () => {
  const odd = [{ id: 'z', label: '', color: [1, 2, 3],
                 polygon: [[0, 0], [3, 0], [3, 3], [0, 3]] }];

  const [node] = graph.seedZoneNodes(odd);

  assert.ok(Number.isInteger(node.xy[0]));
  assert.ok(Number.isInteger(node.xy[1]));
});

test('edge cost is the euclidean pixel distance converted to centimetres', () => {
  const a = { id: 'a', xy: [0, 0] };
  const b = { id: 'b', xy: [30, 40] };   // 50 px

  assert.strictEqual(graph.edgeCostCm(a, b, 10), 5);
});

test('edge cost of a zero-length edge is zero, not NaN', () => {
  const a = { id: 'a', xy: [7, 7] };

  assert.strictEqual(graph.edgeCostCm(a, a, 10), 0);
});

test('reachableFrom walks edges in both directions', () => {
  const reached = graph.reachableFrom(makeGraph(), 'a');

  assert.deepStrictEqual([...reached].sort(), ['a', 'b', 'c']);
});

test('reachableFrom finds the same set starting from the far end', () => {
  const reached = graph.reachableFrom(makeGraph(), 'c');

  assert.deepStrictEqual([...reached].sort(), ['a', 'b', 'c']);
});

test('an isolated node is not reachable', () => {
  const reached = graph.reachableFrom(makeGraph(), 'a');

  assert.strictEqual(reached.has('island'), false);
});

test('reachableFrom from an unknown origin is empty', () => {
  assert.strictEqual(graph.reachableFrom(makeGraph(), 'nope').size, 0);
});

test('danglingEdges finds an edge naming a node that does not exist', () => {
  const g = makeGraph();
  g.edges.push(['b', 'ghost']);

  assert.deepStrictEqual(graph.danglingEdges(g), [['b', 'ghost']]);
});

test('a sound graph has no dangling edges', () => {
  assert.deepStrictEqual(graph.danglingEdges(makeGraph()), []);
});

test('a cycle does not make reachability loop forever', () => {
  const g = makeGraph();
  g.edges.push(['c', 'a']);

  const reached = graph.reachableFrom(g, 'a');

  assert.deepStrictEqual([...reached].sort(), ['a', 'b', 'c']);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/graph.test.js`
Expected: FAIL — `Cannot find module '../src/graph.js'`.

- [ ] **Step 3: Write `src/graph.js`**

```js
;(function (global) {
  'use strict';

  const geometry = (typeof require === 'function')
    ? require('./geometry.js')
    : global.CamioEditor.geometry;

  function seedZoneNodes(zones) {
    return zones.map((zone) => {
      const [cx, cy] = geometry.centroid(zone.polygon);
      return {
        id: `${zone.id}-node`,
        xy: [Math.round(cx), Math.round(cy)],
        zone: zone.color,
      };
    });
  }

  function edgeCostCm(nodeA, nodeB, pixelsPerCm) {
    const dx = nodeA.xy[0] - nodeB.xy[0];
    const dy = nodeA.xy[1] - nodeB.xy[1];
    return Math.sqrt(dx * dx + dy * dy) / pixelsPerCm;
  }

  function nodeById(graph, id) {
    return graph.nodes.find((node) => node.id === id);
  }

  function adjacency(graph) {
    const map = new Map(graph.nodes.map((node) => [node.id, []]));
    for (const [a, b] of graph.edges) {
      if (map.has(a) && map.has(b)) {
        map.get(a).push(b);
        map.get(b).push(a);
      }
    }
    return map;
  }

  /** Breadth-first walk. Edges are undirected, so direction never matters. */
  function reachableFrom(graph, originId) {
    const reached = new Set();
    if (!nodeById(graph, originId)) return reached;

    const neighbours = adjacency(graph);
    const queue = [originId];
    reached.add(originId);

    while (queue.length > 0) {
      const current = queue.shift();
      for (const next of neighbours.get(current) || []) {
        if (!reached.has(next)) {
          reached.add(next);
          queue.push(next);
        }
      }
    }

    return reached;
  }

  function danglingEdges(graph) {
    const ids = new Set(graph.nodes.map((node) => node.id));
    return graph.edges.filter(([a, b]) => !ids.has(a) || !ids.has(b));
  }

  const api = { seedZoneNodes, edgeCostCm, nodeById, reachableFrom, danglingEdges };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    (global.CamioEditor = global.CamioEditor || {}).graph = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
```

Note the dependency line at the top: `require` in Node, the global in the browser. Every
module from here on that needs a sibling uses that same two-line form.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test`
Expected: PASS, 39 tests (27 + 12).

- [ ] **Step 5: Commit**

```bash
git add src/graph.js test/graph.test.js
git commit -m "feat: graph helpers - zone seeding, edge cost, reachability

Zone nodes are seeded from polygon centroids so the tedious part of
authoring - one node per zone, 27 of them on the CNAP plan - needs no
clicks. Reachability exists to catch the defect that would otherwise
surface much later as routing quietly finding no path."
```

---

### Task 5: `validate.js` — the pre-export rule set

**Files:**
- Create: `src/validate.js`, `test/validate.test.js`

**Interfaces:**
- Consumes: `graph.danglingEdges`, `graph.reachableFrom` (Task 4); `geometry.area` (Task 1).
- Produces:
  - `validate(project) -> {blocking: Finding[], warnings: Finding[]}`
  - A `Finding` is `{rule: string, message: string, zoneId?: string, nodeId?: string}`.
  - `MIN_POLYGON_AREA_PX` — the threshold below which a polygon is suspicious (`9`).
  - Rule names, exactly: `zone-without-label`, `duplicate-color`, `no-calibration`, `node-out-of-bounds`, `dangling-edge`, `no-origin`, `self-intersecting-polygon` (all blocking); `zone-without-node`, `unreachable-node`, `tiny-polygon` (all warnings).

- [ ] **Step 1: Write the failing test**

Create `test/validate.test.js`:

```js
'use strict';

const test = require('node:test');
const assert = require('node:assert');

const validate = require('../src/validate.js');

/** A project that passes every rule. Each test breaks exactly one thing. */
function soundProject() {
  return {
    schemaVersion: 1,
    name: 'Sound',
    image: { dataUrl: '', width: 100, height: 100 },
    calibration: { line: [[0, 0], [50, 0]], centimetres: 25, pixelsPerCm: 2 },
    zones: [
      { id: 'zone-1', label: 'A', color: [10, 20, 30],
        polygon: [[0, 0], [40, 0], [40, 40], [0, 40]] },
      { id: 'zone-2', label: 'B', color: [40, 50, 60],
        polygon: [[50, 50], [90, 50], [90, 90], [50, 90]] },
    ],
    graph: {
      origin: 'entrance',
      nodes: [
        { id: 'entrance', xy: [50, 95] },
        { id: 'zone-1-node', xy: [20, 20], zone: [10, 20, 30] },
        { id: 'zone-2-node', xy: [70, 70], zone: [40, 50, 60] },
      ],
      edges: [['entrance', 'zone-1-node'], ['entrance', 'zone-2-node']],
    },
    audio: {},
  };
}

function rules(findings) {
  return findings.map((f) => f.rule).sort();
}

test('a sound project produces no findings at all', () => {
  const result = validate.validate(soundProject());

  assert.deepStrictEqual(result.blocking, []);
  assert.deepStrictEqual(result.warnings, []);
});

test('a zone with no label blocks, and the finding names the zone', () => {
  const p = soundProject();
  p.zones[1].label = '';

  const result = validate.validate(p);

  assert.deepStrictEqual(rules(result.blocking), ['zone-without-label']);
  assert.strictEqual(result.blocking[0].zoneId, 'zone-2');
});

test('a whitespace-only label counts as no label', () => {
  const p = soundProject();
  p.zones[0].label = '   ';

  assert.deepStrictEqual(rules(validate.validate(p).blocking), ['zone-without-label']);
});

test('two zones sharing a colour block', () => {
  const p = soundProject();
  p.zones[1].color = p.zones[0].color.slice();

  assert.ok(rules(validate.validate(p).blocking).includes('duplicate-color'));
});

test('missing calibration blocks', () => {
  const p = soundProject();
  p.calibration = null;

  assert.deepStrictEqual(rules(validate.validate(p).blocking), ['no-calibration']);
});

test('a node outside the image blocks', () => {
  const p = soundProject();
  p.graph.nodes[0].xy = [150, 50];

  const result = validate.validate(p);

  assert.ok(rules(result.blocking).includes('node-out-of-bounds'));
  assert.strictEqual(result.blocking[0].nodeId, 'entrance');
});

test('a node exactly on the far edge is inside the image', () => {
  const p = soundProject();
  p.graph.nodes[0].xy = [99, 99];

  assert.deepStrictEqual(validate.validate(p).blocking, []);
});

test('an edge naming a missing node blocks', () => {
  const p = soundProject();
  p.graph.edges.push(['entrance', 'ghost']);

  assert.ok(rules(validate.validate(p).blocking).includes('dangling-edge'));
});

test('no origin blocks', () => {
  const p = soundProject();
  p.graph.origin = null;

  assert.deepStrictEqual(rules(validate.validate(p).blocking), ['no-origin']);
});

test('a zone with no graph node warns but does not block', () => {
  const p = soundProject();
  p.graph.nodes = p.graph.nodes.filter((n) => n.id !== 'zone-2-node');
  p.graph.edges = [['entrance', 'zone-1-node']];

  const result = validate.validate(p);

  assert.deepStrictEqual(result.blocking, []);
  assert.ok(rules(result.warnings).includes('zone-without-node'));
});

test('a node unreachable from the origin warns', () => {
  const p = soundProject();
  p.graph.edges = [['entrance', 'zone-1-node']];

  const result = validate.validate(p);

  assert.deepStrictEqual(result.blocking, []);
  const unreachable = result.warnings.filter((f) => f.rule === 'unreachable-node');
  assert.strictEqual(unreachable.length, 1);
  assert.strictEqual(unreachable[0].nodeId, 'zone-2-node');
});

test('a self-intersecting polygon blocks', () => {
  // A bowtie: the even-odd fill rule punches a hole through the middle, and a
  // hole reads as "no zone" - a dead spot under a finger.
  const p = soundProject();
  p.zones[0].polygon = [[0, 0], [40, 40], [40, 0], [0, 40]];

  const result = validate.validate(p);

  assert.ok(rules(result.blocking).includes('self-intersecting-polygon'));
  assert.strictEqual(result.blocking[0].zoneId, 'zone-1');
});

test('a sliver polygon warns', () => {
  const p = soundProject();
  p.zones[0].polygon = [[0, 0], [2, 0], [2, 1], [0, 1]];   // area 2

  assert.ok(rules(validate.validate(p).warnings).includes('tiny-polygon'));
});

test('every finding carries a human-readable message', () => {
  const p = soundProject();
  p.zones[0].label = '';
  p.calibration = null;

  const result = validate.validate(p);

  for (const finding of result.blocking.concat(result.warnings)) {
    assert.ok(finding.message.length > 0, `${finding.rule} has no message`);
  }
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/validate.test.js`
Expected: FAIL — `Cannot find module '../src/validate.js'`.

- [ ] **Step 3: Write `src/validate.js`**

```js
;(function (global) {
  'use strict';

  const geometry = (typeof require === 'function')
    ? require('./geometry.js')
    : global.CamioEditor.geometry;
  const graphHelpers = (typeof require === 'function')
    ? require('./graph.js')
    : global.CamioEditor.graph;

  const MIN_POLYGON_AREA_PX = 9;

  function validate(project) {
    const blocking = [];
    const warnings = [];

    for (const zone of project.zones) {
      if (!zone.label || zone.label.trim() === '') {
        blocking.push({
          rule: 'zone-without-label',
          zoneId: zone.id,
          message: `Zone ${zone.id} has no label, so it would never announce itself.`,
        });
      }
    }

    const seenColors = new Map();
    for (const zone of project.zones) {
      const key = zone.color.join(',');
      if (seenColors.has(key)) {
        blocking.push({
          rule: 'duplicate-color',
          zoneId: zone.id,
          message: `Zone ${zone.id} shares colour ${key} with ${seenColors.get(key)}; `
                 + 'the runtime matches colours exactly, so one would shadow the other.',
        });
      } else {
        seenColors.set(key, zone.id);
      }
    }

    for (const zone of project.zones) {
      if (!geometry.isSimple(zone.polygon)) {
        blocking.push({
          rule: 'self-intersecting-polygon',
          zoneId: zone.id,
          message: `Zone ${zone.id} crosses itself. The fill rule would punch a hole `
                 + 'through it, and a hole reads as "no zone" - a dead spot under a finger.',
        });
      }
    }

    if (!project.calibration || !project.calibration.pixelsPerCm) {
      blocking.push({
        rule: 'no-calibration',
        message: 'The map is not calibrated. This is the one value that cannot be '
               + 'recovered later without the physical map in hand.',
      });
    }

    const { width, height } = project.image;
    for (const node of project.graph.nodes) {
      const [x, y] = node.xy;
      if (x < 0 || y < 0 || x >= width || y >= height) {
        blocking.push({
          rule: 'node-out-of-bounds',
          nodeId: node.id,
          message: `Node ${node.id} at ${x},${y} lies outside the ${width}x${height} image.`,
        });
      }
    }

    for (const [a, b] of graphHelpers.danglingEdges(project.graph)) {
      blocking.push({
        rule: 'dangling-edge',
        message: `Edge ${a} - ${b} names a node that does not exist.`,
      });
    }

    if (!project.graph.origin) {
      blocking.push({
        rule: 'no-origin',
        message: 'No origin node is set, so there is no "you are here" to route from.',
      });
    }

    const zoneKeysWithNodes = new Set(
      project.graph.nodes
        .filter((node) => node.zone)
        .map((node) => node.zone.join(',')),
    );
    for (const zone of project.zones) {
      if (!zoneKeysWithNodes.has(zone.color.join(','))) {
        warnings.push({
          rule: 'zone-without-node',
          zoneId: zone.id,
          message: `Zone ${zone.id} has no graph node, so it cannot be a destination.`,
        });
      }
    }

    if (project.graph.origin) {
      const reached = graphHelpers.reachableFrom(project.graph, project.graph.origin);
      for (const node of project.graph.nodes) {
        if (!reached.has(node.id)) {
          warnings.push({
            rule: 'unreachable-node',
            nodeId: node.id,
            message: `Node ${node.id} cannot be reached from the origin. Routing would `
                   + 'silently find no path to it.',
          });
        }
      }
    }

    for (const zone of project.zones) {
      if (geometry.area(zone.polygon) < MIN_POLYGON_AREA_PX) {
        warnings.push({
          rule: 'tiny-polygon',
          zoneId: zone.id,
          message: `Zone ${zone.id} is only a few pixels; a fingertip would never find it.`,
        });
      }
    }

    return { blocking, warnings };
  }

  const api = { validate, MIN_POLYGON_AREA_PX };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    (global.CamioEditor = global.CamioEditor || {}).validate = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test`
Expected: PASS, 53 tests (39 + 14).

- [ ] **Step 5: Commit**

```bash
git add src/validate.js test/validate.test.js
git commit -m "feat: the pre-export rule set

Blocking rules are the ones whose failure produces a map that looks fine
until it is printed and mounted: an unlabelled zone, two zones sharing a
colour, no calibration, a dangling edge, no origin.

The unreachable-node warning earns its place separately - it is the defect
that would otherwise appear weeks later as a routing engine quietly
failing, with the cause sitting in data authored long before."
```

---

### Task 6: `export-model.js` — the `simple_camio` model

**Files:**
- Create: `src/export-model.js`, `test/export-model.test.js`

**Interfaces:**
- Consumes: the project shape (Task 3).
- Produces:
  - `toModel(project, {rasterPath, templatePath, audioDir}) -> {model: {...}}`
  - `audioPathForZone(zone, audioDir) -> string` — `<audioDir>/tts/<zone.id>.wav`.

**Background the implementer needs.** `simple_camio` reads seven model fields by
subscript, so a missing one is a `KeyError` during startup — a crash, not a degraded map.
Verified against that repo's current source:

| Field | Read at | Value to emit |
| --- | --- | --- |
| `modelType` | `simple_camio.py:66` | Exactly `"sift_2d_mediapipe"`; anything else raises `ValueError`. |
| `filename` | zone raster path | `rasterPath` |
| `template_image` | SIFT template | `templatePath` |
| `hotspots` | zone list | one entry per zone |
| `map_description` | `ZoneAudioPlayer` | `project.audio.mapDescription` |
| `crickets` | `initialize_system` | `project.audio.crickets` |
| `heartbeat` | `initialize_system` | `project.audio.heartbeat` |

Read with `.get`, so optional: `blipsound`, `welcome_message`, `goodbye_message`. Also
emit `name`, `mapDescriptionText`, `pixels_per_cm`, and `navigation`.

The whole file is wrapped: `load_map_parameters` returns `map_params['model']`, so the
exported JSON is `{"model": {...}}`.

- [ ] **Step 1: Write the failing test**

Create `test/export-model.test.js`:

```js
'use strict';

const test = require('node:test');
const assert = require('node:assert');

const exportModel = require('../src/export-model.js');

function project() {
  return {
    schemaVersion: 1,
    name: 'CNAP',
    image: { dataUrl: '', width: 960, height: 720 },
    calibration: { line: [[0, 0], [100, 0]], centimetres: 50, pixelsPerCm: 2 },
    zones: [
      { id: 'zone-1', label: 'Паспортні послуги', color: [142, 124, 106],
        polygon: [[0, 0], [10, 0], [10, 10], [0, 10]] },
      { id: 'zone-2', label: 'Консультації', color: [200, 86, 41],
        polygon: [[20, 20], [30, 20], [30, 30], [20, 30]] },
    ],
    graph: {
      origin: 'entrance',
      nodes: [
        { id: 'entrance', xy: [480, 690], label: 'вхід' },
        { id: 'zone-1-node', xy: [5, 5], zone: [142, 124, 106] },
      ],
      edges: [['entrance', 'zone-1-node']],
    },
    audio: {
      blipsound: 'shared/blip.wav',
      welcomeMessage: 'shared/welcome.wav',
      goodbyeMessage: 'shared/goodbye.wav',
      heartbeat: 'shared/heartbeat.wav',
      crickets: 'shared/crickets.wav',
      mapDescription: 'models/CNAP/Audio/tts/map.wav',
      mapDescriptionText: 'План першого поверху',
    },
  };
}

const PATHS = {
  rasterPath: 'models/CNAP/zones.png',
  templatePath: 'models/CNAP/template.png',
  audioDir: 'models/CNAP/Audio',
};

test('the export is wrapped in a "model" key', () => {
  const out = exportModel.toModel(project(), PATHS);

  assert.ok(out.model, 'load_map_parameters reads map_params["model"]');
});

test('every field simple_camio reads by subscript is present', () => {
  const { model } = exportModel.toModel(project(), PATHS);

  for (const key of ['modelType', 'filename', 'template_image', 'hotspots',
                     'map_description', 'crickets', 'heartbeat']) {
    assert.ok(key in model, `${key} missing - simple_camio would raise KeyError`);
  }
});

test('modelType is the one value simple_camio accepts', () => {
  const { model } = exportModel.toModel(project(), PATHS);

  assert.strictEqual(model.modelType, 'sift_2d_mediapipe');
});

test('hotspot colour is RGB, in the same order the project stores it', () => {
  // The model stores RGB; OpenCV reads the raster as BGR. Getting this backwards
  // makes every zone fail to resolve with no error anywhere, so pin it.
  const { model } = exportModel.toModel(project(), PATHS);

  assert.deepStrictEqual(model.hotspots[0].color, [142, 124, 106]);
});

test('one hotspot per zone, carrying the label as textDescription', () => {
  const { model } = exportModel.toModel(project(), PATHS);

  assert.strictEqual(model.hotspots.length, 2);
  assert.strictEqual(model.hotspots[0].textDescription, 'Паспортні послуги');
  assert.strictEqual(model.hotspots[1].textDescription, 'Консультації');
});

test('audioDescription points into the audio directory, keyed by zone id', () => {
  const { model } = exportModel.toModel(project(), PATHS);

  assert.strictEqual(model.hotspots[0].audioDescription,
                     'models/CNAP/Audio/tts/zone-1.wav');
});

test('audio paths use the zone id, not the label', () => {
  // Labels are Ukrainian; deriving filenames from them would need
  // transliteration, and a renamed label would orphan its clip.
  const { model } = exportModel.toModel(project(), PATHS);

  for (const hotspot of model.hotspots) {
    assert.match(hotspot.audioDescription, /\/zone-\d+\.wav$/);
  }
});

test('the navigation block is copied through unchanged', () => {
  const p = project();

  const { model } = exportModel.toModel(p, PATHS);

  assert.deepStrictEqual(model.navigation, p.graph);
});

test('pixels_per_cm comes from the calibration', () => {
  const { model } = exportModel.toModel(project(), PATHS);

  assert.strictEqual(model.pixels_per_cm, 2);
});

test('paths are taken from the options, not guessed', () => {
  const { model } = exportModel.toModel(project(), PATHS);

  assert.strictEqual(model.filename, 'models/CNAP/zones.png');
  assert.strictEqual(model.template_image, 'models/CNAP/template.png');
});

test('the optional audio fields are emitted under their snake_case model names', () => {
  const { model } = exportModel.toModel(project(), PATHS);

  assert.strictEqual(model.welcome_message, 'shared/welcome.wav');
  assert.strictEqual(model.goodbye_message, 'shared/goodbye.wav');
  assert.strictEqual(model.blipsound, 'shared/blip.wav');
});

test('exporting without calibration throws rather than emitting a broken model', () => {
  const p = project();
  p.calibration = null;

  assert.throws(() => exportModel.toModel(p, PATHS), /calibration/i);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/export-model.test.js`
Expected: FAIL — `Cannot find module '../src/export-model.js'`.

- [ ] **Step 3: Write `src/export-model.js`**

```js
;(function (global) {
  'use strict';

  // The only value simple_camio's initialize_system accepts; anything else
  // raises ValueError there.
  const MODEL_TYPE = 'sift_2d_mediapipe';

  /**
   * Clip paths are keyed by zone id rather than by label. Labels are Ukrainian,
   * so deriving a filename from one would need transliteration, and renaming a
   * label would orphan the clip it already had.
   */
  function audioPathForZone(zone, audioDir) {
    return `${audioDir}/tts/${zone.id}.wav`;
  }

  function toModel(project, { rasterPath, templatePath, audioDir }) {
    if (!project.calibration || !project.calibration.pixelsPerCm) {
      throw new Error('cannot export: the project has no calibration');
    }

    const audio = project.audio || {};

    return {
      model: {
        name: project.name,
        modelType: MODEL_TYPE,
        filename: rasterPath,
        template_image: templatePath,
        pixels_per_cm: project.calibration.pixelsPerCm,

        map_description: audio.mapDescription,
        mapDescriptionText: audio.mapDescriptionText,
        blipsound: audio.blipsound,
        welcome_message: audio.welcomeMessage,
        goodbye_message: audio.goodbyeMessage,
        heartbeat: audio.heartbeat,
        crickets: audio.crickets,

        // RGB, matching what the project stores. The raster is written as BGR
        // by the exporter in raster.js; these two orders must not be confused.
        hotspots: project.zones.map((zone) => ({
          color: zone.color.slice(),
          textDescription: zone.label,
          audioDescription: audioPathForZone(zone, audioDir),
        })),

        navigation: project.graph,
      },
    };
  }

  const api = { toModel, audioPathForZone, MODEL_TYPE };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    (global.CamioEditor = global.CamioEditor || {})['export-model'] = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test`
Expected: PASS, 65 tests (53 + 12).

- [ ] **Step 5: Commit**

```bash
git add src/export-model.js test/export-model.test.js
git commit -m "feat: export the simple_camio model

Seven fields are read by subscript over there, so a missing one crashes the
app at startup rather than degrading the map; each is pinned by a test that
names the consequence.

Hotspot colours are RGB while the raster is BGR. That asymmetry has no
symptom when you get it wrong - every zone simply stops resolving - so both
sides are pinned."
```

---

### Task 7: `raster.js` — the flat zone image

**Files:**
- Create: `src/raster.js`, `test/raster.test.js`

**Interfaces:**
- Consumes: `geometry.bounds`, `geometry.pointInPolygon` (Task 1).
- Produces:
  - `rasterize(project) -> {width, height, data: Uint8ClampedArray}` — RGBA, row-major, ready for `new ImageData(data, width, height)`.
  - `BACKGROUND` — `[255, 255, 255]`, the "no zone" colour.

**Why this returns bytes rather than drawing.** Canvas is unavailable in Node without a
native dependency, which the zero-dependency rule forbids — a canvas-based exporter could
not be tested at all. Writing pixels directly also makes anti-aliasing impossible by
construction: there is no smoothing step to forget to switch off.

**Channel order.** `ImageData` is RGBA. The project stores zone colours as RGB, so they
go in directly. The BGR that OpenCV sees is a property of how *it* reads a PNG, not of
what we write — do not pre-swap anything here.

- [ ] **Step 1: Write the failing test**

Create `test/raster.test.js`:

```js
'use strict';

const test = require('node:test');
const assert = require('node:assert');

const raster = require('../src/raster.js');

function twoZoneProject() {
  return {
    image: { dataUrl: '', width: 10, height: 10 },
    zones: [
      { id: 'zone-1', label: 'A', color: [10, 20, 30],
        polygon: [[0, 0], [5, 0], [5, 5], [0, 5]] },
      { id: 'zone-2', label: 'B', color: [200, 100, 50],
        polygon: [[5, 5], [10, 5], [10, 10], [5, 10]] },
    ],
  };
}

function pixelAt(result, x, y) {
  const i = (y * result.width + x) * 4;
  return [result.data[i], result.data[i + 1], result.data[i + 2], result.data[i + 3]];
}

function distinctColors(result) {
  const seen = new Set();
  for (let i = 0; i < result.data.length; i += 4) {
    seen.add(`${result.data[i]},${result.data[i + 1]},${result.data[i + 2]}`);
  }
  return seen;
}

test('the result is RGBA bytes of the image size', () => {
  const result = raster.rasterize(twoZoneProject());

  assert.strictEqual(result.width, 10);
  assert.strictEqual(result.height, 10);
  assert.strictEqual(result.data.length, 10 * 10 * 4);
});

test('every pixel is fully opaque', () => {
  const result = raster.rasterize(twoZoneProject());

  for (let i = 3; i < result.data.length; i += 4) {
    assert.strictEqual(result.data[i], 255);
  }
});

test('a pixel inside a zone carries that zone colour exactly', () => {
  const result = raster.rasterize(twoZoneProject());

  assert.deepStrictEqual(pixelAt(result, 2, 2), [10, 20, 30, 255]);
  assert.deepStrictEqual(pixelAt(result, 7, 7), [200, 100, 50, 255]);
});

test('a pixel in no zone is the background white', () => {
  const result = raster.rasterize(twoZoneProject());

  assert.deepStrictEqual(pixelAt(result, 8, 1), [255, 255, 255, 255]);
});

test('NO colour exists beyond the background and the declared zones', () => {
  // This is the assertion that guards the anti-aliasing constraint. The runtime
  // matches colours exactly, so a single blended edge pixel belongs to no zone.
  const result = raster.rasterize(twoZoneProject());

  assert.deepStrictEqual(
    [...distinctColors(result)].sort(),
    ['10,20,30', '200,100,50', '255,255,255'].sort(),
  );
});

test('a later zone wins where polygons overlap', () => {
  const p = twoZoneProject();
  p.zones[1].polygon = [[0, 0], [5, 0], [5, 5], [0, 5]];   // same as zone-1
  p.zones[1].color = [1, 2, 3];

  const result = raster.rasterize(p);

  assert.deepStrictEqual(pixelAt(result, 2, 2), [1, 2, 3, 255]);
});

test('an empty project is all background and nothing else', () => {
  const result = raster.rasterize({ image: { width: 4, height: 4 }, zones: [] });

  assert.deepStrictEqual([...distinctColors(result)], ['255,255,255']);
});

test('a polygon reaching past the image edge is clipped, not wrapped', () => {
  const p = twoZoneProject();
  p.zones = [{ id: 'z', label: 'A', color: [9, 9, 9],
               polygon: [[-5, -5], [5, -5], [5, 5], [-5, 5]] }];

  const result = raster.rasterize(p);

  assert.deepStrictEqual(pixelAt(result, 0, 0), [9, 9, 9, 255]);
  assert.deepStrictEqual(pixelAt(result, 9, 9), [255, 255, 255, 255]);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/raster.test.js`
Expected: FAIL — `Cannot find module '../src/raster.js'`.

- [ ] **Step 3: Write `src/raster.js`**

```js
;(function (global) {
  'use strict';

  const geometry = (typeof require === 'function')
    ? require('./geometry.js')
    : global.CamioEditor.geometry;

  // What the runtime reads as "no zone here".
  const BACKGROUND = [255, 255, 255];

  /**
   * Paint each zone's pixels directly into an RGBA buffer.
   *
   * Zones are drawn in order, so a later polygon overwrites an earlier one where
   * they overlap - which is exactly what the flat image will show, and what the
   * editor tells the user to expect.
   *
   * Pixel centres are tested, so a polygon edge falls between pixels rather than
   * producing a blended row. There is no anti-aliasing anywhere in this path.
   */
  function rasterize(project) {
    const { width, height } = project.image;
    const data = new Uint8ClampedArray(width * height * 4);

    for (let i = 0; i < data.length; i += 4) {
      data[i] = BACKGROUND[0];
      data[i + 1] = BACKGROUND[1];
      data[i + 2] = BACKGROUND[2];
      data[i + 3] = 255;
    }

    for (const zone of project.zones) {
      const b = geometry.bounds(zone.polygon);
      const minX = Math.max(0, Math.floor(b.minX));
      const maxX = Math.min(width - 1, Math.ceil(b.maxX));
      const minY = Math.max(0, Math.floor(b.minY));
      const maxY = Math.min(height - 1, Math.ceil(b.maxY));

      const [r, g, bl] = zone.color;

      for (let y = minY; y <= maxY; y += 1) {
        for (let x = minX; x <= maxX; x += 1) {
          if (!geometry.pointInPolygon([x + 0.5, y + 0.5], zone.polygon)) continue;

          const i = (y * width + x) * 4;
          data[i] = r;
          data[i + 1] = g;
          data[i + 2] = bl;
          data[i + 3] = 255;
        }
      }
    }

    return { width, height, data };
  }

  const api = { rasterize, BACKGROUND };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    (global.CamioEditor = global.CamioEditor || {}).raster = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test`
Expected: PASS, 73 tests (65 + 8).

If `pixel inside a zone` fails on a boundary pixel, check the `+ 0.5` pixel-centre offset
before changing `pointInPolygon` — the geometry module's edge rule is pinned by Task 1's
tests and should not be adjusted to suit this one.

- [ ] **Step 5: Commit**

```bash
git add src/raster.js test/raster.test.js
git commit -m "feat: rasterise zones to RGBA bytes

Returning bytes rather than drawing on a canvas is what makes this
testable at all - canvas needs a native dependency in Node, which the
zero-dependency rule forbids. It also makes anti-aliasing impossible by
construction instead of by remembering to switch it off.

The load-bearing test asserts no colour exists beyond the background and
the declared zones: one blended edge pixel would belong to no zone at all."
```

---

### Task 8: `index.html` shell, image loading, and rendering

The browser half starts here. From now on the pure modules are consumed, not changed.

**Files:**
- Create: `index.html`, `src/ui/render.js`, `src/ui/app.js`

**Interfaces:**
- Consumes: `CamioEditor.project` (Task 3), `CamioEditor.geometry` (Task 1).
- Produces:
  - `CamioEditor.render.draw(ctx, state)` — repaints everything from state.
  - `CamioEditor.app` — the single mutable `state` object plus `setState`/`subscribe`:

```js
state = {
  project: null,        // the project object, or null before an image is loaded
  image: null,          // HTMLImageElement once loaded
  mode: 'zones',        // 'zones' | 'labels' | 'calibrate' | 'graph'
  draft: null,          // in-progress polygon / calibration line / edge
  selectedZoneId: null,
  selectedNodeId: null,
  view: { scale: 1, offsetX: 0, offsetY: 0 },
}
```

- [ ] **Step 1: Write `index.html`**

Script order matters: pure modules first, then UI, then the boot call. Every tag is a
classic script — no `type="module"`, which would be CORS-blocked under `file://` and break
opening the page by double-click.

```html
<!doctype html>
<html lang="uk">
<head>
<meta charset="utf-8">
<title>Simple CamIO — редактор карт</title>
<style>
  :root { --panel: 320px; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 14px system-ui, sans-serif; display: flex; height: 100vh; }
  #stage { flex: 1; position: relative; background: #f4f4f5; overflow: hidden; }
  #canvas { position: absolute; inset: 0; }
  #panel { width: var(--panel); border-left: 1px solid #d4d4d8; padding: 12px;
           overflow-y: auto; background: #fff; }
  #toolbar { position: absolute; top: 8px; left: 8px; z-index: 2; display: flex; gap: 4px; }
  #toolbar button[aria-pressed="true"] { background: #18181b; color: #fff; }
  #drop { position: absolute; inset: 0; display: grid; place-items: center;
          background: #fafafa; font-size: 16px; color: #52525b; }
  .findings { margin-top: 12px; }
  .finding { padding: 6px 8px; margin: 4px 0; border-radius: 4px; }
  .finding.blocking { background: #fee2e2; }
  .finding.warning  { background: #fef3c7; }
</style>
</head>
<body>
<div id="stage">
  <div id="toolbar">
    <button data-mode="zones"     aria-pressed="true">Зони</button>
    <button data-mode="labels"    aria-pressed="false">Підписи</button>
    <button data-mode="calibrate" aria-pressed="false">Масштаб</button>
    <button data-mode="graph"     aria-pressed="false">Граф</button>
  </div>
  <canvas id="canvas"></canvas>
  <div id="drop">Перетягни зображення карти сюди, або <input id="file" type="file" accept="image/*"></div>
</div>
<aside id="panel"></aside>

<script src="src/geometry.js"></script>
<script src="src/palette.js"></script>
<script src="src/project.js"></script>
<script src="src/graph.js"></script>
<script src="src/validate.js"></script>
<script src="src/export-model.js"></script>
<script src="src/raster.js"></script>
<script src="src/ui/render.js"></script>
<script src="src/ui/modes.js"></script>
<script src="src/ui/panel.js"></script>
<script src="src/ui/app.js"></script>
<script>CamioEditor.app.boot();</script>
</body>
</html>
```

`src/ui/modes.js` and `src/ui/panel.js` are created in Tasks 9-12. Until then, create both
as one-line stubs so the page loads without a 404:

```js
;(function (global) { 'use strict';
  (global.CamioEditor = global.CamioEditor || {}).modes = { attach() {} };
})(globalThis);
```

- [ ] **Step 2: Write `src/ui/render.js`**

```js
;(function (global) {
  'use strict';

  const geometry = global.CamioEditor.geometry;

  function drawPolygon(ctx, polygon, { stroke, fill }) {
    if (polygon.length === 0) return;

    ctx.beginPath();
    ctx.moveTo(polygon[0][0], polygon[0][1]);
    for (const [x, y] of polygon.slice(1)) ctx.lineTo(x, y);
    ctx.closePath();

    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1.5; ctx.stroke(); }
  }

  function rgba(color, alpha) {
    return `rgba(${color[0]},${color[1]},${color[2]},${alpha})`;
  }

  function draw(ctx, state) {
    const { canvas } = ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    if (!state.image) return;

    const { scale, offsetX, offsetY } = state.view;
    ctx.setTransform(scale, 0, 0, scale, offsetX, offsetY);
    ctx.drawImage(state.image, 0, 0);

    for (const zone of state.project.zones) {
      const selected = zone.id === state.selectedZoneId;
      drawPolygon(ctx, zone.polygon, {
        fill: rgba(zone.color, selected ? 0.65 : 0.4),
        stroke: selected ? '#18181b' : rgba(zone.color, 0.9),
      });

      const [cx, cy] = geometry.centroid(zone.polygon);
      if (zone.label) {
        ctx.fillStyle = '#18181b';
        ctx.font = `${12 / scale}px system-ui, sans-serif`;
        ctx.fillText(zone.label, cx, cy);
      }
    }

    const graph = state.project.graph;
    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 2 / scale;
    for (const [a, b] of graph.edges) {
      const from = graph.nodes.find((n) => n.id === a);
      const to = graph.nodes.find((n) => n.id === b);
      if (!from || !to) continue;
      ctx.beginPath();
      ctx.moveTo(from.xy[0], from.xy[1]);
      ctx.lineTo(to.xy[0], to.xy[1]);
      ctx.stroke();
    }

    for (const node of graph.nodes) {
      const isOrigin = node.id === graph.origin;
      ctx.beginPath();
      ctx.arc(node.xy[0], node.xy[1], (isOrigin ? 7 : 4) / scale, 0, Math.PI * 2);
      ctx.fillStyle = isOrigin ? '#dc2626' : (node.zone ? '#2563eb' : '#71717a');
      ctx.fill();
      if (node.id === state.selectedNodeId) {
        ctx.strokeStyle = '#18181b';
        ctx.lineWidth = 2 / scale;
        ctx.stroke();
      }
    }

    if (state.draft && state.draft.polygon) {
      drawPolygon(ctx, state.draft.polygon, { stroke: '#18181b' });
    }
    if (state.draft && state.draft.line) {
      const [[x1, y1], [x2, y2]] = state.draft.line;
      ctx.strokeStyle = '#16a34a';
      ctx.lineWidth = 2 / scale;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
  }

  (global.CamioEditor = global.CamioEditor || {}).render = { draw };
})(globalThis);
```

- [ ] **Step 3: Write `src/ui/app.js`**

```js
;(function (global) {
  'use strict';

  const CE = global.CamioEditor;

  const state = {
    project: null,
    image: null,
    mode: 'zones',
    draft: null,
    selectedZoneId: null,
    selectedNodeId: null,
    view: { scale: 1, offsetX: 0, offsetY: 0 },
  };

  const listeners = [];

  function subscribe(fn) { listeners.push(fn); }

  function notify() {
    for (const fn of listeners) fn(state);
  }

  function canvasPoint(event) {
    const canvas = document.getElementById('canvas');
    const rect = canvas.getBoundingClientRect();
    const { scale, offsetX, offsetY } = state.view;
    return [
      (event.clientX - rect.left - offsetX) / scale,
      (event.clientY - rect.top - offsetY) / scale,
    ];
  }

  function fitView() {
    const canvas = document.getElementById('canvas');
    canvas.width = canvas.clientWidth;
    canvas.height = canvas.clientHeight;

    const { width, height } = state.project.image;
    const scale = Math.min(canvas.width / width, canvas.height / height) * 0.95;
    state.view = {
      scale,
      offsetX: (canvas.width - width * scale) / 2,
      offsetY: (canvas.height - height * scale) / 2,
    };
  }

  function redraw() {
    const canvas = document.getElementById('canvas');
    CE.render.draw(canvas.getContext('2d'), state);
  }

  function loadImageFile(file) {
    const url = URL.createObjectURL(file);
    const image = new Image();

    image.onload = () => {
      state.image = image;
      state.project = CE.project.create({
        name: file.name.replace(/\.[^.]+$/, ''),
        imageDataUrl: url,
        width: image.naturalWidth,
        height: image.naturalHeight,
      });
      document.getElementById('drop').style.display = 'none';
      fitView();
      notify();
      redraw();
    };

    image.onerror = () => {
      window.alert(`Не вдалося прочитати зображення: ${file.name}`);
    };

    image.src = url;
  }

  function setMode(mode) {
    state.mode = mode;
    state.draft = null;
    for (const button of document.querySelectorAll('#toolbar button')) {
      button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
    }
    notify();
    redraw();
  }

  function boot() {
    const stage = document.getElementById('stage');

    document.getElementById('file').addEventListener('change', (event) => {
      if (event.target.files[0]) loadImageFile(event.target.files[0]);
    });

    stage.addEventListener('dragover', (event) => event.preventDefault());
    stage.addEventListener('drop', (event) => {
      event.preventDefault();
      const file = event.dataTransfer.files[0];
      if (file) loadImageFile(file);
    });

    for (const button of document.querySelectorAll('#toolbar button')) {
      button.addEventListener('click', () => setMode(button.dataset.mode));
    }

    window.addEventListener('resize', () => {
      if (state.project) { fitView(); redraw(); }
    });

    CE.modes.attach({ state, canvasPoint, notify, redraw });
    if (CE.panel) CE.panel.attach({ state, notify, redraw });
  }

  CE.app = { state, boot, subscribe, notify, redraw, setMode, canvasPoint, fitView };
})(globalThis);
```

- [ ] **Step 4: Verify the page loads from the filesystem**

There is nothing to unit-test here — this task is wiring. Verify by hand:

1. Open `index.html` by double-click (a `file://` URL).
2. Open the browser console. **It must be empty** — any CORS or 404 error means a script
   tag is wrong or a stub is missing.
3. Drag a PNG onto the page. It should appear, centred and scaled to fit.
4. In the console, run `CamioEditor.app.state.project.image` and confirm the width and
   height match the file.
5. Click each toolbar button and confirm the pressed state moves.

- [ ] **Step 5: Confirm the pure modules still pass**

Run: `node --test`
Expected: PASS, 73 tests — unchanged. This task adds no pure logic.

- [ ] **Step 6: Commit**

```bash
git add index.html src/ui/
git commit -m "feat: the page shell, image loading, and canvas rendering

Classic script tags in dependency order, so the page opens from a file://
URL by double-click. An image arrives by file input or drag-and-drop
because fetch() of a local path is CORS-blocked there, and a picked file
also leaves the canvas untainted, which is what lets us read pixels later.

On-device verification of this task is by hand: the browser console must
be empty when the page loads."
```

---

### Task 9: Zone drawing and the label panel

**Files:**
- Create: `src/ui/panel.js`
- Modify: `src/ui/modes.js` (replace the stub)

**Interfaces:**
- Consumes: `CamioEditor.app` (Task 8), `CamioEditor.palette.allocate` (Task 2), `CamioEditor.validate` (Task 5).
- Produces:
  - `CamioEditor.modes.attach({state, canvasPoint, notify, redraw})` — binds pointer and key handlers for every mode. Tasks 10 and 11 extend the same function.
  - `CamioEditor.panel.attach({state, notify, redraw})` and `CamioEditor.panel.render(state)`.
  - `nextZoneId(zones) -> string` on **`CamioEditor.project`** (added to `src/project.js` in Step 3 of this task, not to the panel — it needs to be testable) — `zone-<n>` with `n` one past the highest existing number, so deleting a zone never recycles an id that an audio path already used.

- [ ] **Step 1: Write `src/ui/modes.js`**

Zone mode: click adds a vertex; `Enter` or a click within 8 image-pixels of the first
vertex closes the polygon; `Escape` abandons the draft; `Backspace` removes the last
vertex. Shift-drag draws a rectangle.

```js
;(function (global) {
  'use strict';

  const CE = global.CamioEditor;
  const CLOSE_RADIUS_PX = 8;

  function attach({ state, canvasPoint, notify, redraw }) {
    const canvas = document.getElementById('canvas');

    function finishPolygon() {
      const polygon = state.draft && state.draft.polygon;
      if (!polygon || polygon.length < 3) { state.draft = null; redraw(); return; }

      const usedColors = state.project.zones.map((z) => z.color);
      const zone = {
        id: CE.panel.nextZoneId(state.project.zones),
        label: '',
        color: CE.palette.allocate(usedColors),
        polygon,
      };
      state.project.zones.push(zone);
      state.selectedZoneId = zone.id;
      state.draft = null;
      notify();
      redraw();
    }

    canvas.addEventListener('pointerdown', (event) => {
      if (!state.project) return;
      const point = canvasPoint(event);

      if (state.mode === 'zones') {
        if (event.shiftKey) {
          state.draft = { rectStart: point, polygon: [point, point, point, point] };
          return;
        }
        const polygon = (state.draft && state.draft.polygon) || [];
        const first = polygon[0];
        if (first) {
          const dx = point[0] - first[0];
          const dy = point[1] - first[1];
          if (Math.sqrt(dx * dx + dy * dy) < CLOSE_RADIUS_PX) { finishPolygon(); return; }
        }
        state.draft = { polygon: polygon.concat([point]) };
        redraw();
      }
    });

    canvas.addEventListener('pointermove', (event) => {
      if (!state.draft || !state.draft.rectStart) return;
      const [x0, y0] = state.draft.rectStart;
      const [x1, y1] = canvasPoint(event);
      state.draft.polygon = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
      redraw();
    });

    canvas.addEventListener('pointerup', () => {
      if (state.draft && state.draft.rectStart) finishPolygon();
    });

    window.addEventListener('keydown', (event) => {
      if (!state.project) return;

      if (event.key === 'Escape') { state.draft = null; redraw(); }
      if (event.key === 'Enter' && state.mode === 'zones') finishPolygon();
      if (event.key === 'Backspace' && state.draft && state.draft.polygon) {
        event.preventDefault();
        state.draft.polygon = state.draft.polygon.slice(0, -1);
        redraw();
      }
    });
  }

  (global.CamioEditor = global.CamioEditor || {}).modes = { attach };
})(globalThis);
```

- [ ] **Step 2: Write `src/ui/panel.js`**

```js
;(function (global) {
  'use strict';

  const CE = global.CamioEditor;

  function nextZoneId(zones) {
    let highest = 0;
    for (const zone of zones) {
      const match = /^zone-(\d+)$/.exec(zone.id);
      if (match) highest = Math.max(highest, Number(match[1]));
    }
    return `zone-${highest + 1}`;
  }

  function swatch(color) {
    return `<span style="display:inline-block;width:12px;height:12px;`
         + `background:rgb(${color.join(',')});border:1px solid #999"></span>`;
  }

  function render(state) {
    const panel = document.getElementById('panel');
    if (!state.project) { panel.innerHTML = '<p>Завантаж зображення карти.</p>'; return; }

    const zones = state.project.zones;
    panel.innerHTML = `
      <h2 style="margin:0 0 8px;font-size:15px">Зони (${zones.length})</h2>
      <div id="zone-list"></div>
      <div class="findings" id="findings"></div>
    `;

    const list = panel.querySelector('#zone-list');
    for (const zone of zones) {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;gap:6px;align-items:center;margin:4px 0';
      row.innerHTML = `${swatch(zone.color)}
        <input value="${zone.label.replace(/"/g, '&quot;')}"
               placeholder="Підпис зони" style="flex:1;min-width:0">
        <button title="Видалити">×</button>`;

      const input = row.querySelector('input');
      input.addEventListener('input', () => { zone.label = input.value; renderFindings(state); });
      input.addEventListener('focus', () => {
        state.selectedZoneId = zone.id;
        CE.app.redraw();
      });
      row.querySelector('button').addEventListener('click', () => {
        state.project.zones = state.project.zones.filter((z) => z.id !== zone.id);
        render(state);
        CE.app.redraw();
      });

      list.appendChild(row);
    }

    renderFindings(state);
  }

  function renderFindings(state) {
    const host = document.getElementById('findings');
    if (!host) return;

    const { blocking, warnings } = CE.validate.validate(state.project);
    const rows = blocking.map((f) => `<div class="finding blocking">${f.message}</div>`)
      .concat(warnings.map((f) => `<div class="finding warning">${f.message}</div>`));

    host.innerHTML = rows.length
      ? `<h2 style="margin:8px 0;font-size:15px">Перевірка</h2>${rows.join('')}`
      : '<h2 style="margin:8px 0;font-size:15px">Перевірка</h2><p>Готово до експорту.</p>';
  }

  function attach({ state }) {
    CE.app.subscribe(render);
    render(state);
  }

  (global.CamioEditor = global.CamioEditor || {}).panel = { attach, render, nextZoneId };
})(globalThis);
```

- [ ] **Step 3: Add a test for `nextZoneId`**

It is the one piece of logic in this task worth pinning: recycling an id would point two
zones at the same audio clip. Since `panel.js` is browser-only, test the rule by copying
the function into a pure module instead — add it to `src/project.js`'s API and have
`panel.js` call `CE.project.nextZoneId`.

Append to `test/project.test.js`:

```js
test('nextZoneId does not recycle an id after a deletion', () => {
  const zones = [{ id: 'zone-1' }, { id: 'zone-2' }, { id: 'zone-3' }];

  const remaining = zones.filter((z) => z.id !== 'zone-2');

  assert.strictEqual(project.nextZoneId(remaining), 'zone-4');
});

test('nextZoneId starts at 1 for an empty project', () => {
  assert.strictEqual(project.nextZoneId([]), 'zone-1');
});

test('nextZoneId ignores ids that do not match the pattern', () => {
  assert.strictEqual(project.nextZoneId([{ id: 'entrance' }]), 'zone-1');
});
```

Move `nextZoneId` into `src/project.js` (exported alongside `create`), delete it from
`panel.js`, and have `modes.js` call `CE.project.nextZoneId`.

- [ ] **Step 4: Run tests**

Run: `node --test`
Expected: PASS, 76 tests (73 + 3).

- [ ] **Step 5: Verify by hand**

1. Open `index.html`, drop in an image.
2. Click three points, press `Enter`. A filled polygon appears with a colour swatch in the
   panel.
3. Type a label. The `zone-without-label` finding disappears as you type.
4. Draw a second polygon. Its colour differs from the first.
5. Shift-drag. A rectangle zone appears.
6. Delete the first zone, draw a new one, and confirm the new id is `zone-3` — not a
   recycled `zone-1`.
7. Press `Escape` mid-draft and confirm the partial polygon vanishes without creating a
   zone.

- [ ] **Step 6: Commit**

```bash
git add src/ui/modes.js src/ui/panel.js src/project.js test/project.test.js
git commit -m "feat: draw zones and label them

Polygon by clicks, rectangle by shift-drag, Enter to close, Escape to
abandon. Colours are allocated automatically so two zones can never
collide by hand.

nextZoneId lives in project.js rather than the panel so it can be tested:
recycling an id after a deletion would point two zones at one audio clip."
```

---

### Task 10: Calibration

**Files:**
- Modify: `src/ui/modes.js`, `src/ui/panel.js`
- Create: `src/calibration.js`, `test/calibration.test.js`

**Interfaces:**
- Consumes: `CamioEditor.app` (Task 8).
- Produces:
  - `CamioEditor.calibration.pixelsPerCm(line, centimetres) -> number` — throws on a zero-length line or a non-positive length.
  - Calibration mode: drag a line, then type the real length in the panel.

- [ ] **Step 1: Write the failing test**

Create `test/calibration.test.js`:

```js
'use strict';

const test = require('node:test');
const assert = require('node:assert');

const calibration = require('../src/calibration.js');

test('a 100px line over 50cm is 2 pixels per cm', () => {
  assert.strictEqual(calibration.pixelsPerCm([[0, 0], [100, 0]], 50), 2);
});

test('the line may run in any direction', () => {
  assert.strictEqual(calibration.pixelsPerCm([[0, 0], [30, 40]], 25), 2);
});

test('direction does not matter', () => {
  const forward = calibration.pixelsPerCm([[10, 10], [110, 10]], 50);
  const backward = calibration.pixelsPerCm([[110, 10], [10, 10]], 50);

  assert.strictEqual(forward, backward);
});

test('a zero-length line throws instead of returning Infinity', () => {
  assert.throws(() => calibration.pixelsPerCm([[5, 5], [5, 5]], 10), /length/i);
});

test('a non-positive real length throws', () => {
  assert.throws(() => calibration.pixelsPerCm([[0, 0], [10, 0]], 0), /centimetres/i);
  assert.throws(() => calibration.pixelsPerCm([[0, 0], [10, 0]], -5), /centimetres/i);
});

test('the CNAP figure is reproduced from a plausible measurement', () => {
  // 960px wide sheet measured at 46.85cm gives the 20.49 in the shipped model.
  const value = calibration.pixelsPerCm([[0, 0], [960, 0]], 46.85);

  assert.ok(Math.abs(value - 20.49) < 0.01, `got ${value}`);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/calibration.test.js`
Expected: FAIL — `Cannot find module '../src/calibration.js'`.

- [ ] **Step 3: Write `src/calibration.js`**

```js
;(function (global) {
  'use strict';

  /**
   * Pixels per centimetre from a line drawn across a known real distance.
   *
   * Throws rather than returning Infinity or NaN: this value ends up in the
   * exported model, and a silently broken scale is unrecoverable later without
   * the physical map in hand.
   */
  function pixelsPerCm(line, centimetres) {
    if (!(centimetres > 0)) {
      throw new Error(`centimetres must be greater than zero, got ${centimetres}`);
    }

    const [[x1, y1], [x2, y2]] = line;
    const pixels = Math.sqrt((x2 - x1) ** 2 + (y2 - y1) ** 2);
    if (pixels === 0) {
      throw new Error('the calibration line has zero length');
    }

    return pixels / centimetres;
  }

  const api = { pixelsPerCm };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    (global.CamioEditor = global.CamioEditor || {}).calibration = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
```

Add `<script src="src/calibration.js"></script>` to `index.html`, after `src/project.js`.

- [ ] **Step 4: Add the calibration mode to `src/ui/modes.js`**

Inside `attach`, extend the three pointer handlers with a `calibrate` branch:

```js
      if (state.mode === 'calibrate') {
        state.draft = { lineStart: point, line: [point, point] };
        redraw();
        return;
      }
```

in `pointerdown`;

```js
      if (state.draft && state.draft.lineStart) {
        state.draft.line = [state.draft.lineStart, canvasPoint(event)];
        redraw();
        return;
      }
```

in `pointermove`; and in `pointerup`:

```js
      if (state.draft && state.draft.lineStart) {
        const line = state.draft.line;
        state.draft = { line, awaitingLength: true };
        notify();
        redraw();
      }
```

- [ ] **Step 5: Add the calibration panel to `src/ui/panel.js`**

In `render`, when `state.mode === 'calibrate'`, show the current value and, when
`state.draft && state.draft.awaitingLength`, a number input plus a confirm button:

```js
    if (state.mode === 'calibrate') {
      const current = state.project.calibration;
      const block = document.createElement('div');
      block.innerHTML = `
        <h2 style="margin:8px 0;font-size:15px">Масштаб</h2>
        <p>${current
            ? `${current.pixelsPerCm.toFixed(2)} пікс/см`
            : 'Не задано. Проведи лінію по відомій відстані.'}</p>
        ${state.draft && state.draft.awaitingLength
          ? `<label>Довжина лінії, см:
               <input id="cm" type="number" min="0.1" step="0.1" style="width:80px"></label>
             <button id="set-cm">Застосувати</button>`
          : ''}`;
      panel.insertBefore(block, panel.firstChild);

      const button = block.querySelector('#set-cm');
      if (button) {
        button.addEventListener('click', () => {
          const centimetres = Number(block.querySelector('#cm').value);
          try {
            const value = CE.calibration.pixelsPerCm(state.draft.line, centimetres);
            state.project.calibration = {
              line: state.draft.line, centimetres, pixelsPerCm: value,
            };
            state.draft = null;
            render(state);
            CE.app.redraw();
          } catch (error) {
            window.alert(error.message);
          }
        });
      }
    }
```

- [ ] **Step 6: Run tests**

Run: `node --test`
Expected: PASS, 82 tests (76 + 6).

- [ ] **Step 7: Verify by hand**

1. Switch to Масштаб. Drag a line across the image.
2. Type a length, click Застосувати. The panel shows pixels/cm and the
   `no-calibration` finding disappears.
3. Drag a zero-length line (click without moving), type a length, and confirm an alert
   appears rather than the value becoming `Infinity`.
4. Type `0` as the length and confirm it is rejected.

- [ ] **Step 8: Commit**

```bash
git add src/calibration.js test/calibration.test.js src/ui/ index.html
git commit -m "feat: calibrate pixels per centimetre

Drag a line across a known distance and type its length. The conversion
throws on a zero-length line or a non-positive real length instead of
producing Infinity or NaN, because this is the one value that cannot be
recovered later without the physical map in hand."
```

---

### Task 11: The graph mode

**Files:**
- Modify: `src/ui/modes.js`, `src/ui/panel.js`

**Interfaces:**
- Consumes: `CamioEditor.graph.seedZoneNodes` (Task 4), `CamioEditor.app` (Task 8).
- Produces: graph editing — seed zone nodes, add corridor nodes, connect, set origin, delete.

- [ ] **Step 1: Add graph interaction to `src/ui/modes.js`**

Rules, in `pointerdown` under `state.mode === 'graph'`:

- A click within 10 image-pixels of an existing node **selects** it; if a node was already
  selected, it creates an edge between the two instead and clears the selection.
- A click on empty space adds a corridor node (`waypoint-<n>`) and selects it.
- `o` sets the selected node as `origin`.
- `Delete` removes the selected node and every edge touching it.

```js
      if (state.mode === 'graph') {
        const graph = state.project.graph;
        const hit = graph.nodes.find((node) => {
          const dx = node.xy[0] - point[0];
          const dy = node.xy[1] - point[1];
          return Math.sqrt(dx * dx + dy * dy) < 10;
        });

        if (hit) {
          if (state.selectedNodeId && state.selectedNodeId !== hit.id) {
            const pair = [state.selectedNodeId, hit.id];
            const exists = graph.edges.some(
              ([a, b]) => (a === pair[0] && b === pair[1]) || (a === pair[1] && b === pair[0]),
            );
            if (!exists) graph.edges.push(pair);
            state.selectedNodeId = null;
          } else {
            state.selectedNodeId = hit.id;
          }
        } else {
          const waypoints = graph.nodes.filter((n) => /^waypoint-\d+$/.test(n.id));
          const node = {
            id: `waypoint-${waypoints.length + 1}`,
            xy: [Math.round(point[0]), Math.round(point[1])],
          };
          graph.nodes.push(node);
          state.selectedNodeId = node.id;
        }

        notify();
        redraw();
        return;
      }
```

And in the `keydown` handler:

```js
      if (state.mode === 'graph' && state.selectedNodeId) {
        const graph = state.project.graph;

        if (event.key === 'o' || event.key === 'O') {
          graph.origin = state.selectedNodeId;
          notify();
          redraw();
        }

        if (event.key === 'Delete') {
          const id = state.selectedNodeId;
          graph.nodes = graph.nodes.filter((n) => n.id !== id);
          graph.edges = graph.edges.filter(([a, b]) => a !== id && b !== id);
          if (graph.origin === id) graph.origin = null;
          state.selectedNodeId = null;
          notify();
          redraw();
        }
      }
```

- [ ] **Step 2: Add the graph panel to `src/ui/panel.js`**

When `state.mode === 'graph'`, prepend a block with a "Засіяти вузли зон" button and a
count of nodes and edges:

```js
    if (state.mode === 'graph') {
      const graph = state.project.graph;
      const block = document.createElement('div');
      block.innerHTML = `
        <h2 style="margin:8px 0;font-size:15px">Граф</h2>
        <p>${graph.nodes.length} вузлів, ${graph.edges.length} ребер.
           Початок: ${graph.origin || '—'}</p>
        <button id="seed">Засіяти вузли зон</button>
        <p style="color:#71717a">Клік по вузлу — вибрати, клік по другому — ребро.
           <kbd>o</kbd> — початок, <kbd>Delete</kbd> — видалити.</p>`;
      panel.insertBefore(block, panel.firstChild);

      block.querySelector('#seed').addEventListener('click', () => {
        const existing = new Set(graph.nodes.map((n) => n.id));
        for (const node of CE.graph.seedZoneNodes(state.project.zones)) {
          if (!existing.has(node.id)) graph.nodes.push(node);
        }
        render(state);
        CE.app.redraw();
      });
    }
```

Seeding is idempotent by id, so pressing it twice after adding a zone tops up the missing
nodes rather than duplicating the existing ones.

- [ ] **Step 3: Run tests**

Run: `node --test`
Expected: PASS, 82 tests — unchanged. The graph logic this task uses was tested in Task 4;
this is wiring.

- [ ] **Step 4: Verify by hand**

1. Draw two zones with labels. Switch to Граф and click Засіяти вузли зон — two blue nodes
   appear at the polygon centroids.
2. Click Засіяти again and confirm no duplicates appear.
3. Click empty space three times — grey waypoint nodes appear.
4. Click one node then another — a blue edge appears between them. Click the same pair
   again and confirm no duplicate edge is added.
5. Select a node, press `o` — it turns red and the panel shows it as the origin.
6. Connect only some nodes and confirm `unreachable-node` warnings list exactly the
   unconnected ones.
7. Select a node with edges, press `Delete`, and confirm both the node and its edges
   vanish and no `dangling-edge` finding appears.

Step 7 is the one that matters: a delete that left its edges behind would produce exactly
the dangling edge the validator blocks on, and the bug would be in the editor rather than
the data.

- [ ] **Step 5: Commit**

```bash
git add src/ui/
git commit -m "feat: author the navigation graph

Zone nodes seed from polygon centroids, so the tedious 27 on the CNAP plan
need no clicks; seeding is idempotent by id, so it tops up after a new zone
instead of duplicating. Clicks place waypoints and connect nodes, 'o' marks
the origin.

Deleting a node removes its edges too - leaving them would manufacture the
dangling-edge case the validator blocks on."
```

---

### Task 12: Export

**Files:**
- Create: `src/ui/export.js`
- Modify: `index.html`, `src/ui/panel.js`

**Interfaces:**
- Consumes: `CamioEditor.validate` (Task 5), `CamioEditor['export-model']` (Task 6), `CamioEditor.raster` (Task 7), `CamioEditor.project.serialize` (Task 3).
- Produces:
  - `CamioEditor.exporter.downloadProject(state)`
  - `CamioEditor.exporter.downloadAll(state)` — refuses when validation blocks.
  - `CamioEditor.exporter.rasterBlob(state) -> Promise<Blob>`

- [ ] **Step 1: Write `src/ui/export.js`**

```js
;(function (global) {
  'use strict';

  const CE = global.CamioEditor;

  function download(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  }

  function jsonBlob(value) {
    return new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' });
  }

  function slug(name) {
    return (name || 'map').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-|-$/g, '') || 'map';
  }

  function downloadProject(state) {
    const base = slug(state.project.name);
    download(jsonBlob(CE.project.serialize(state.project)),
             `${base}.camio-project.json`);
  }

  /**
   * Put the rasteriser's bytes on a canvas and ask for a PNG. The canvas never
   * draws the zones itself - it only carries pixels that were already decided -
   * so there is no smoothing step that could blend a zone edge.
   */
  function rasterBlob(state) {
    const { width, height, data } = CE.raster.rasterize(state.project);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d').putImageData(new ImageData(data, width, height), 0, 0);

    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('the browser refused to encode the PNG'));
      }, 'image/png');   // PNG only: JPEG would blend every zone edge
    });
  }

  async function downloadAll(state) {
    const { blocking } = CE.validate.validate(state.project);
    if (blocking.length > 0) {
      window.alert(
        `Експорт заблоковано (${blocking.length}):\n\n`
        + blocking.map((f) => `• ${f.message}`).join('\n'),
      );
      return;
    }

    const base = slug(state.project.name);
    const paths = {
      rasterPath: `models/${base}/${base}.png`,
      templatePath: `models/${base}/template.png`,
      audioDir: `models/${base}/Audio`,
    };

    downloadProject(state);
    download(jsonBlob(CE['export-model'].toModel(state.project, paths)), `${base}.json`);
    download(await rasterBlob(state), `${base}.png`);
  }

  (global.CamioEditor = global.CamioEditor || {}).exporter = {
    downloadProject, downloadAll, rasterBlob,
  };
})(globalThis);
```

Add `<script src="src/ui/export.js"></script>` to `index.html`, after `src/raster.js`.

- [ ] **Step 2: Add the export buttons to `src/ui/panel.js`**

At the end of `render`, append:

```js
    const actions = document.createElement('div');
    actions.style.cssText = 'margin-top:12px;display:flex;gap:6px;flex-wrap:wrap';
    actions.innerHTML = `
      <button id="save-project">Зберегти проєкт</button>
      <button id="export-all">Експортувати все</button>
      <label style="flex:1 0 100%;margin-top:6px">Відкрити проєкт:
        <input id="open-project" type="file" accept=".json"></label>`;
    panel.appendChild(actions);

    actions.querySelector('#save-project')
      .addEventListener('click', () => CE.exporter.downloadProject(state));
    actions.querySelector('#export-all')
      .addEventListener('click', () => CE.exporter.downloadAll(state));
    actions.querySelector('#open-project').addEventListener('change', (event) => {
      const file = event.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const loaded = CE.project.deserialize(JSON.parse(reader.result));
          state.project = loaded;
          const image = new Image();
          image.onload = () => {
            state.image = image;
            document.getElementById('drop').style.display = 'none';
            CE.app.fitView();
            render(state);
            CE.app.redraw();
          };
          image.src = loaded.image.dataUrl;
        } catch (error) {
          window.alert(`Не вдалося відкрити проєкт: ${error.message}`);
        }
      };
      reader.readAsText(file);
    });
```

Re-opening works because the project file embeds the image as a data URI — a project
referencing an image by path would break the moment either file moved.

- [ ] **Step 3: Run tests**

Run: `node --test`
Expected: PASS, 82 tests — unchanged. Every exported value was pinned in Tasks 3, 5, 6
and 7; this task is browser plumbing.

- [ ] **Step 4: Verify the whole round trip by hand**

1. Author a small map: image, two labelled zones, calibration, two seeded nodes plus a
   waypoint, edges, an origin.
2. Click Експортувати все with a zone label emptied first — confirm an alert lists the
   blocking findings and **no files download**. All-or-nothing matters: a partial set
   looks usable.
3. Restore the label and export again. Three files arrive.
4. Open the exported `.json` and check: `modelType` is `sift_2d_mediapipe`, all seven
   subscripted fields are present, `hotspots[0].color` matches the swatch, and
   `navigation` carries the nodes, edges and origin.
5. Open the exported `.png` in an image viewer and confirm flat colours with no gradient
   at the zone borders.
6. Reload the page, open the saved `.camio-project.json`, and confirm the image, both
   polygons, labels, calibration and graph all come back.

- [ ] **Step 5: Verify the export against the real consumer**

The point of the whole exercise. In the `simple_camio` repo:

```bash
cd ../simple_camio
.venv/bin/python -c "
import json, cv2 as cv, numpy as np
model = json.load(open('/path/to/exported.json'))['model']
img = cv.imread('/path/to/exported.png', cv.IMREAD_COLOR)
print('modelType:', model['modelType'])
print('raster:', img.shape)
declared = {tuple(reversed(h['color'])) for h in model['hotspots']}
cols = {tuple(int(c) for c in c) for c in np.unique(img.reshape(-1,3), axis=0)}
extra = cols - declared - {(255,255,255)}
print('hotspots:', len(declared), 'colours in raster:', len(cols))
print('undeclared colours (must be empty):', extra)
"
```

Expected: `undeclared colours (must be empty): set()`. Anything listed there is either an
anti-aliasing leak or a channel-order mistake, and both make zones silently unresolvable.

- [ ] **Step 6: Commit**

```bash
git add src/ui/export.js src/ui/panel.js index.html
git commit -m "feat: export the project, the model, and the raster

Export is all-or-nothing: a blocked validation produces no files at all,
rather than a partial set that looks usable. The canvas only carries bytes
the rasteriser already decided, so there is no smoothing step that could
blend a zone edge, and the format is PNG because JPEG would blend all of
them.

Re-opening a project works because the image is embedded as a data URI; a
path reference would break the moment either file moved."
```

---

## After the last task

- [ ] Full suite green: `node --test` — expected 82 tests.
- [ ] `index.html` opens from a `file://` URL with an empty console.
- [ ] The round-trip check in Task 12 Step 5 reports no undeclared colours.
- [ ] Author a real map end to end and keep the three exported files somewhere the
      routing project can use them.
- [ ] Merge `spec/map-editor` into `master`.
- [ ] Still open, by design: importing the three existing maps, and the routing engine
      that consumes the `navigation` block this editor now produces.
