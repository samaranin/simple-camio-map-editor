'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { extract } = require('../src/mask-contours.js');
const { rasterize } = require('../src/raster.js');
const { pointInZone, area } = require('../src/geometry.js');

const color = [7, 123, 241];
const white = [255, 255, 255];

function mask(width, height, pixel) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < width * height; p++) {
    data.set([...pixel(p % width, Math.floor(p / width), p), 255], p * 4);
  }
  return { width, height, data };
}

function roundTrip(image) {
  const [polygon, ...rings] = extract(image, [color])[0].sort((a, b) => area(b) - area(a));
  const zone = { color, polygon, rings };
  const result = rasterize({ image, zones: [zone] });
  assert.deepEqual(result.data, image.data);
  return zone;
}

test('all nonempty 3x3 masks survive tracing including corners, holes and diagonal contacts', () => {
  for (let n = 1; n < 512; n++) {
    const image = mask(3, 3, (x, y, p) => n & (1 << p) ? color : white);
    const zone = roundTrip(image);
    for (let i = 0; i < 9; i++) {
      assert.equal(pointInZone([i % 3 + 0.5, Math.floor(i / 3) + 0.5], zone), !!(n & (1 << i)));
    }
  }
});

test('a rectangular room with a courtyard and island has three four-corner contours', () => {
  const image = mask(120, 100, (x, y) => x < 10 || x >= 110 || y < 8 || y > 91 ||
    (x >= 30 && x <= 44 && y >= 35 && y < 66) ? color : white);
  const zone = roundTrip(image);
  assert.deepEqual([zone.polygon, ...zone.rings].map(r => r.length), [4, 4, 4]);
});

test('a long stepped edge keeps every pixel', () => {
  const image = mask(130, 95, (x, y) => x <= y ? color : white);
  const zone = roundTrip(image);
  delete zone.rings;
  assert.deepEqual(rasterize({ image, zones: [zone] }).data, image.data);
});

test('normalization removes dark walls and thin antialiasing, and rejects an undeclared room', () => {
  const image = mask(15, 10, x => x < 3 ? [0, 0, 0] : x < 5 ? [20, 20, 20] : color);
  const [polygon] = extract(image, [color])[0];
  assert.equal(area(polygon), 100);
  assert.throws(() => extract(mask(10, 10, x => x < 5 ? color : [50, 50, 50]), [color]));
  assert.throws(() => extract(image, [color, color]));
  assert.throws(() => extract(image, [color, white]));
  assert.throws(() => extract(image, [color, [1, 2, 3]]));
  image.data[3] = 0;
  assert.throws(() => extract(image, [color]));
});

test('a seeded graph node stays out of a courtyard', () => {
  const { seedZoneNodes } = require('../src/graph.js');
  const zone = roundTrip(mask(80, 80, (x, y) =>
    (x < 20 || x >= 60 || y < 20 || y >= 60) ? color : white));
  const [node] = seedZoneNodes([zone]);
  assert.equal(pointInZone(node.xy, zone), true);
});

test('detail narration uses the zone ID and stays distinct from the title WAV', () => {
  const { toModel } = require('../src/export-model.js');
  const project = require('../src/project.js').create({ name: 'Карта' });
  project.calibration = { pixelsPerCm: 20 };
  project.zones = [{ id: 'zone-1', color, label: 'Зала', description: 'Інший вхід' }];
  const paths = { rasterPath: 'map.png', templatePath: 'template.png', audioDir: 'Audio' };
  const [item] = toModel(project, paths).model.hotspots;
  assert.equal(item.detailText, 'Інший вхід');
  assert.equal(item.detailAudio, 'Audio/tts/zone-1-detail.wav');
  assert.equal(item.audioDescription, 'Audio/tts/zone-1.wav');
});
