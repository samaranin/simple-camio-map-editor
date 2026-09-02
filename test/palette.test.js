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

test('colorForIndex yields the expected value for a known index', () => {
  // A changed constant is caught by verifying a specific output.
  // Index 7 is used (not 0) because 0 * GOLDEN_ANGLE = 0 regardless of
  // the constant value, so an index-0 assertion cannot detect changes to
  // GOLDEN_ANGLE. Index 7 depends on all three constants: GOLDEN_ANGLE,
  // SATURATION, and VALUE.
  assert.deepStrictEqual(palette.colorForIndex(7), [82, 76, 217]);
});

test('the first 64 colours are all distinct', () => {
  const seen = new Set();
  for (let i = 0; i < 64; i += 1) {
    seen.add(palette.colorForIndex(i).join(','));
  }

  assert.strictEqual(seen.size, 64);
});

test('white is never produced, because white means "no zone"', () => {
  for (let i = 0; i < 4096; i += 1) {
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

test('allocate throws when the palette is exhausted', () => {
  // Collect all 846 distinct colours in the palette.
  const distinctColours = new Set();
  for (let i = 0; i < 4096; i += 1) {
    distinctColours.add(palette.colorForIndex(i).join(','));
  }
  const allColours = Array.from(distinctColours).map((s) => s.split(',').map(Number));

  // With all colours used, allocate must throw.
  assert.throws(
    () => palette.allocate(allColours),
    /exhaust/i,
  );

  // With one colour removed, allocate returns exactly that colour.
  const removedColour = allColours[0];
  const usedWithoutOne = allColours.slice(1);
  assert.deepStrictEqual(palette.allocate(usedWithoutOne), removedColour);
});
