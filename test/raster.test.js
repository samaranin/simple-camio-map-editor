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

test('a polygon reaching past every image edge is clipped, not wrapped', () => {
  // A cross whose four arms all overhang the 10x10 image, so the scan bounds
  // reach every clamp - including the width-1/height-1 ones a polygon that
  // stops inside the image never touches.
  //
  // The four background corners are what make a missing clamp visible: an
  // unclamped x runs past the row end, and (y * width + x) then lands on a
  // pixel in a LATER row that no polygon covers. Dropping Math.min paints
  // (0,7); dropping Math.max on x paints (7,2). Both are asserted white below.
  //
  // The two y clamps cannot be pinned this way and are defensive only: a y past
  // the last row puts the index past the end of the buffer, and a typed array
  // drops an out-of-range write in silence, so no pixel changes.
  const p = twoZoneProject();
  p.zones = [{ id: 'z', label: 'A', color: [9, 9, 9],
               polygon: [[3, -5], [7, -5], [7, 3], [15, 3], [15, 7], [7, 7],
                         [7, 15], [3, 15], [3, 7], [-5, 7], [-5, 3], [3, 3]] }];

  const result = raster.rasterize(p);

  // Every arm is painted right up to the edge it overhangs.
  assert.deepStrictEqual(pixelAt(result, 0, 5), [9, 9, 9, 255]);   // left arm
  assert.deepStrictEqual(pixelAt(result, 9, 5), [9, 9, 9, 255]);   // right arm
  assert.deepStrictEqual(pixelAt(result, 5, 0), [9, 9, 9, 255]);   // top arm
  assert.deepStrictEqual(pixelAt(result, 5, 9), [9, 9, 9, 255]);   // bottom arm

  // ... and nothing bled into a corner the cross does not cover.
  assert.deepStrictEqual(pixelAt(result, 0, 7), [255, 255, 255, 255]);
  assert.deepStrictEqual(pixelAt(result, 7, 2), [255, 255, 255, 255]);
  assert.deepStrictEqual(pixelAt(result, 0, 0), [255, 255, 255, 255]);
  assert.deepStrictEqual(pixelAt(result, 9, 9), [255, 255, 255, 255]);

  // The buffer is still exactly the image, so no write escaped it.
  assert.strictEqual(result.data.length, 10 * 10 * 4);
});
