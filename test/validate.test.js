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

  const result = validate.validate(p);

  assert.ok(rules(result.blocking).includes('dangling-edge'));
  const danglingEdge = result.blocking.find((f) => f.rule === 'dangling-edge');
  assert.strictEqual(danglingEdge.nodeId, 'ghost');
});

test('no origin blocks', () => {
  const p = soundProject();
  p.graph.origin = null;

  assert.deepStrictEqual(rules(validate.validate(p).blocking), ['no-origin']);
});

test('missing pixelsPerCm in calibration blocks', () => {
  const p = soundProject();
  p.calibration = {};

  assert.deepStrictEqual(rules(validate.validate(p).blocking), ['no-calibration']);
});

test('an origin naming a non-existent node blocks', () => {
  const p = soundProject();
  p.graph.origin = 'ghost';

  const result = validate.validate(p);

  assert.strictEqual(result.blocking.length, 1);
  assert.strictEqual(result.blocking[0].rule, 'no-origin');
  assert.match(result.blocking[0].message, /ghost/);
  assert.match(result.blocking[0].message, /не існує/);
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

test('a node naming a zone colour no zone carries blocks', () => {
  // The residue of a deleted zone: the zone is gone, its seeded node is not.
  const p = soundProject();
  p.zones = p.zones.filter((z) => z.id !== 'zone-2');

  const result = validate.validate(p);

  assert.ok(rules(result.blocking).includes('node-without-zone'));
  const finding = result.blocking.find((f) => f.rule === 'node-without-zone');
  assert.strictEqual(finding.nodeId, 'zone-2-node');
});

test('an orphaned node does not suppress the warning for the zone that reused its colour', () => {
  // The exact hazard: delete a zone, draw another, and palette.allocate hands
  // the new zone the freed colour. Keyed by colour alone, zone-without-node saw
  // the orphan and stayed quiet - so nothing at all was reported. The orphan
  // itself must now block.
  const p = soundProject();
  p.zones = [
    { id: 'zone-1', label: 'A', color: [10, 20, 30],
      polygon: [[0, 0], [40, 0], [40, 40], [0, 40]] },
    { id: 'zone-3', label: 'C', color: [70, 80, 90],
      polygon: [[50, 50], [90, 50], [90, 90], [50, 90]] },
  ];

  const result = validate.validate(p);

  assert.ok(rules(result.blocking).includes('node-without-zone'));
  assert.ok(rules(result.warnings).includes('zone-without-node'));
});

test('a node whose zone colour is still in use does not block', () => {
  assert.deepStrictEqual(validate.validate(soundProject()).blocking, []);
});

test('two nodes claiming one zone colour block, under duplicate-color', () => {
  // The residue after the freed colour comes back round: the deleted zone's
  // node now matches a live zone by colour, so node-without-zone cannot see it,
  // and a router resolving the colour has two places to choose from.
  const p = soundProject();
  p.graph.nodes.push({ id: 'stale-node', xy: [90, 10], zone: [10, 20, 30] });

  const result = validate.validate(p);

  assert.ok(rules(result.blocking).includes('duplicate-color'));
  const finding = result.blocking.find((f) => f.rule === 'duplicate-color');
  assert.strictEqual(finding.nodeId, 'stale-node');
  assert.match(finding.message, /zone-1-node/);
});

test('two nodes sharing an id block', () => {
  const p = soundProject();
  p.graph.nodes.push({ id: 'zone-1-node', xy: [21, 21], zone: [10, 20, 30] });

  const result = validate.validate(p);

  assert.ok(rules(result.blocking).includes('duplicate-node-id'));
  const finding = result.blocking.find((f) => f.rule === 'duplicate-node-id');
  assert.strictEqual(finding.nodeId, 'zone-1-node');
});

test('a fully occluded zone blocks when raster coverage is checked', () => {
  // A small zone drawn first, a big one over it. Both are simple, both are well
  // above the sliver threshold, and only the rasteriser can tell that the first
  // one contributes no pixel at all to the exported image.
  const p = soundProject();
  p.zones[0].polygon = [[10, 10], [20, 10], [20, 20], [10, 20]];
  p.zones[1].polygon = [[0, 0], [100, 0], [100, 100], [0, 100]];
  p.graph.nodes[1].xy = [15, 15];
  p.graph.nodes[2].xy = [50, 50];

  const result = validate.validate(p, { rasterCoverage: true });

  assert.ok(rules(result.blocking).includes('zone-with-no-pixels'));
  const finding = result.blocking.find((f) => f.rule === 'zone-with-no-pixels');
  assert.strictEqual(finding.zoneId, 'zone-1');
});

test('a zone drawn entirely outside the image blocks the same way', () => {
  const p = soundProject();
  p.zones[0].polygon = [[200, 200], [240, 200], [240, 240], [200, 240]];

  const result = validate.validate(p, { rasterCoverage: true });

  assert.ok(rules(result.blocking).includes('zone-with-no-pixels'));
});

test('raster coverage is off by default, so per-keystroke validation stays cheap', () => {
  // Pins the opt-in, not a preference: validate() runs on every keystroke in a
  // label field, and rasterising the whole map there would stall typing.
  const p = soundProject();
  p.zones[0].polygon = [[10, 10], [20, 10], [20, 20], [10, 20]];
  p.zones[1].polygon = [[0, 0], [100, 0], [100, 100], [0, 100]];
  p.graph.nodes[1].xy = [15, 15];
  p.graph.nodes[2].xy = [50, 50];

  assert.deepStrictEqual(rules(validate.validate(p).blocking), []);
});

test('a sound project passes with raster coverage on too', () => {
  const result = validate.validate(soundProject(), { rasterCoverage: true });

  assert.deepStrictEqual(result.blocking, []);
  assert.deepStrictEqual(result.warnings, []);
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
