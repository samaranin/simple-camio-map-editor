'use strict';

const test = require('node:test');
const assert = require('node:assert');

const raster = require('../src/raster.js');
const exportModel = require('../src/export-model.js');
const validate = require('../src/validate.js');

/**
 * The one assertion no single-module test can make.
 *
 * The consumer matches a hotspot colour against a pixel of the PNG exactly, so
 * the two exported artefacts have to agree on the whole SET of colours: every
 * hotspot needs pixels somewhere in the raster, and every non-background colour
 * in the raster needs a hotspot. raster.js and export-model.js each hold half of
 * that and neither can see the other, which is where the RGB-vs-BGR confusion
 * and the occluded-zone hole both live.
 */

const PATHS = {
  rasterPath: 'models/CNAP/CNAP.png',
  templatePath: 'models/CNAP/template.png',
  audioDir: 'models/CNAP/Audio',
};

const AUDIO = {
  blipsound: 'shared/blip.wav',
  welcomeMessage: 'shared/welcome.wav',
  goodbyeMessage: 'shared/goodbye.wav',
  heartbeat: 'shared/heartbeat.wav',
  crickets: 'shared/crickets.wav',
  mapDescription: 'models/CNAP/Audio/tts/map.wav',
  mapDescriptionText: 'План першого поверху',
};

/** Four zones that tile the image, plus one island. Nothing is occluded. */
function fixture() {
  return {
    schemaVersion: 1,
    name: 'CNAP',
    image: { dataUrl: 'data:image/png;base64,AAAA', width: 40, height: 40 },
    calibration: { line: [[0, 0], [20, 0]], centimetres: 10, pixelsPerCm: 2 },
    zones: [
      { id: 'zone-1', label: 'Паспортні послуги', color: [217, 76, 76],
        polygon: [[0, 0], [20, 0], [20, 20], [0, 20]] },
      { id: 'zone-2', label: 'Консультації', color: [76, 217, 128],
        polygon: [[20, 0], [40, 0], [40, 20], [20, 20]] },
      { id: 'zone-3', label: 'Каса', color: [128, 76, 217],
        polygon: [[0, 20], [20, 20], [20, 40], [0, 40]] },
      { id: 'zone-4', label: 'Вихід', color: [217, 200, 76],
        polygon: [[20, 20], [30, 20], [30, 30], [20, 30]] },
    ],
    graph: {
      origin: 'entrance',
      nodes: [
        { id: 'entrance', xy: [35, 35] },
        { id: 'zone-1-node', xy: [10, 10], zone: [217, 76, 76] },
        { id: 'zone-2-node', xy: [30, 10], zone: [76, 217, 128] },
        { id: 'zone-3-node', xy: [10, 30], zone: [128, 76, 217] },
        { id: 'zone-4-node', xy: [25, 25], zone: [217, 200, 76] },
      ],
      edges: [['entrance', 'zone-4-node'], ['zone-4-node', 'zone-1-node'],
              ['zone-1-node', 'zone-2-node'], ['zone-1-node', 'zone-3-node']],
    },
    audio: Object.assign({}, AUDIO),
  };
}

/** Every colour actually painted, background excluded. */
function paintedColors(project) {
  const image = raster.rasterize(project);
  const seen = new Set();
  for (let i = 0; i < image.data.length; i += 4) {
    seen.add(`${image.data[i]},${image.data[i + 1]},${image.data[i + 2]}`);
  }
  seen.delete(raster.BACKGROUND.join(','));
  return seen;
}

function hotspotColors(project) {
  const { model } = exportModel.toModel(project, PATHS);
  return new Set(model.hotspots.map((hotspot) => hotspot.color.join(',')));
}

test('the raster paints exactly the colours the model declares as hotspots', () => {
  const project = fixture();

  assert.deepStrictEqual(
    [...paintedColors(project)].sort(),
    [...hotspotColors(project)].sort(),
  );
});

test('the agreement is on RGB, in the project order, with no channel reversed', () => {
  // A reversed triple in either module would still leave the two SETS the same
  // size, so pin the order itself against a colour whose channels are all
  // distinct. The consumer's cv2.imread hands it B,G,R; the file does not.
  const project = fixture();
  const painted = paintedColors(project);

  assert.ok(painted.has('217,76,76'), 'the raster does not hold the project RGB');
  assert.ok(!painted.has('76,76,217'), 'the raster reversed a channel triple');
  assert.ok(hotspotColors(project).has('217,76,76'));
});

test('a fully occluded zone breaks the agreement, and validate is what stops it', () => {
  // zone-4 sits inside zone-1's square and is drawn BEFORE it, so the raster
  // holds three colours while the model declares four: the model would promise
  // a region no finger could ever trigger. The agreement is not weakened to
  // accommodate that - zone-with-no-pixels blocks the export instead, so no
  // project that passes the gate can reach this state.
  const project = fixture();
  project.zones = [project.zones[3], project.zones[0], project.zones[1], project.zones[2]];
  project.zones[0].polygon = [[5, 5], [15, 5], [15, 15], [5, 15]];

  assert.notDeepStrictEqual(
    [...paintedColors(project)].sort(),
    [...hotspotColors(project)].sort(),
  );

  const { blocking } = validate.validate(project, { rasterCoverage: true });
  const rules = blocking.map((f) => f.rule);

  assert.ok(rules.includes('zone-with-no-pixels'), `blocking was ${rules.join(', ')}`);
  assert.strictEqual(blocking.find((f) => f.rule === 'zone-with-no-pixels').zoneId, 'zone-4');
});

test('every project that clears the export gate has the two sets in agreement', () => {
  const project = fixture();

  assert.deepStrictEqual(validate.validate(project, { rasterCoverage: true }).blocking, []);
  assert.deepStrictEqual(
    [...paintedColors(project)].sort(),
    [...hotspotColors(project)].sort(),
  );
});
