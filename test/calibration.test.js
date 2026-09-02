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
