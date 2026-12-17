const { test } = require('node:test');
const assert = require('node:assert/strict');
const { select } = require('../src/region.js');
const { rasterize } = require('../src/raster.js');

function image(width, height, pixel) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set(pixel(i % width, Math.floor(i / width)), i * 4);
  return { data, width, height };
}

test('selection does not cross diagonals, separated colors or row boundaries', () => {
  const src = image(12, 6, (x,y) => [((x < 3 || x >= 9) && y < 3) || (x >= 3 && x < 6 && y >= 3) ? 10 : 90,0,0,255]);
  assert.equal(select(src, 0, 0, 0).count, 9);
  assert.equal(select(src, 11, 2, 0).count, 9);
  assert.equal(select(src, 3, 3, 0).count, 9);
});

test('threshold is inclusive and relative to the seed across a gradient', () => {
  const src = image(16, 10, x => [0,0,x * 10,255]);
  assert.equal(select(src, 0, 0, 20).count, 30);
  assert.equal(select(src, 5, 5, 20).count, 50);
  assert.equal(select(src, 5, 5, 0).count, 10);
});

test('transparent barriers and holes survive export at the exact pixel boundaries', () => {
  const src = image(20, 20, (x,y) => [20,20,20, x === 13 || (x >= 3 && x < 7 && y >= 4 && y < 9) ? 0 : 255]);
  const region = select(src, 0, 0, 100);
  assert.equal(region.rings.length, 1);
  const mask = rasterize({ image: src, zones: [{ ...region, color: [0,1,2] }] });
  for (let i = 0; i < 400; i++) {
    assert.equal(mask.data[i * 4] === 0, i % 20 < 13 && !!src.data[i * 4 + 3]);
  }
  assert.throws(() => select(src, 13, 0, 10));
  assert.throws(() => select(src, 20, 0, 10));
  assert.throws(() => select(src, -1, 0, 10));
});

test('a single stray pixel cannot create a zone', () => {
  assert.throws(() => select(image(1, 1, () => [0,0,0,255]), 0, 0, 0), /Замала/);
});

test('optional pinhole cleanup preserves protected pixels and larger openings', () => {
  const src = image(10, 10, (x,y) =>
    [y === 5 && [2,4,6,7].includes(x) ? 200 : 0, 0, 0, x === 4 && y === 5 ? 0 : 255]);
  assert.equal(select(src, 0, 0, 0).count, 96);
  const region = select(src, 0, 0, 0, true);
  assert.equal(region.count, 97);
  assert.equal(region.rings.length, 2);
});
