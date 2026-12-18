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

test('every field simple_camio reads by subscript is present and non-empty', () => {
  const { model } = exportModel.toModel(project(), PATHS);

  for (const key of ['modelType', 'filename', 'template_image', 'hotspots',
                     'map_description', 'crickets', 'heartbeat']) {
    const value = model[key];
    // hotspots may be an empty array; other fields must be non-empty.
    if (key === 'hotspots') {
      assert.ok(Array.isArray(value), `${key} is not an array`);
    } else {
      assert.ok(value, `${key} is missing or empty - simple_camio would raise KeyError`);
    }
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

test('audio paths use the zone id, not the label, and include the full path', () => {
  // Labels are Ukrainian; deriving filenames from them would need
  // transliteration, and a renamed label would orphan its clip.
  const { model } = exportModel.toModel(project(), PATHS);

  assert.strictEqual(model.hotspots[0].audioDescription,
                     'models/CNAP/Audio/tts/zone-1.wav');
  assert.strictEqual(model.hotspots[1].audioDescription,
                     'models/CNAP/Audio/tts/zone-2.wav');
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

test('exporting with empty audio object throws, naming the missing fields', () => {
  // map_description is NOT among them any more: it is derived from audioDir
  // rather than stored, so it cannot go missing. One fewer way to ship a model
  // that crashes the consumer.
  const p = project();
  p.audio = {};

  assert.throws(() => exportModel.toModel(p, PATHS),
                /missing required fields.*crickets.*heartbeat/);
});

test('map_description is derived, with simple_camio\'s own underscore stem', () => {
  // A hyphen would have the synthesiser write map_description.wav while the
  // model referenced map-description.wav - generated, then never loaded.
  const { model } = exportModel.toModel(project(), PATHS);

  assert.strictEqual(model.map_description, 'models/CNAP/Audio/tts/map_description.wav');
});

test('exporting with missing rasterPath throws, naming the missing fields', () => {
  const paths = {
    templatePath: 'models/CNAP/template.png',
    audioDir: 'models/CNAP/Audio',
  };

  assert.throws(() => exportModel.toModel(project(), paths),
                /missing required fields.*filename/);
});

test('the model names the narration language', () => {
  const p = project();
  assert.ok(!('lang' in exportModel.toModel(p, PATHS).model), 'Ukrainian is the default');
  p.audio.lang = 'en-US';
  assert.strictEqual(exportModel.toModel(p, PATHS).model.lang, 'en-US');
});
