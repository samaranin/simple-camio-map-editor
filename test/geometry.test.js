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

test('a triangle is simple, short-circuiting before any edge pair is compared', () => {
  // n < 4: there is no non-adjacent pair to test, so this pins the early exit
  // and nothing else. The pentagon below is what exercises the skip logic.
  assert.strictEqual(geometry.isSimple([[0, 0], [10, 0], [5, 8]]), true);
});

test('adjacent edges sharing a vertex are skipped, not counted as a crossing', () => {
  // A convex pentagon. Every pair of adjacent edges here would be reported as
  // intersecting without the two skips: segmentsIntersect's orientation tests
  // both come out true at a shared vertex, because the zero it produces there
  // falls on the same side of the > 0 comparison as the far endpoint. So the
  // whole polygon hangs on `j === i + 1` and on the i=0/j=n-1 closing pair.
  const pentagon = [[0, 0], [10, 0], [13, 8], [5, 14], [-3, 8]];

  assert.strictEqual(geometry.isSimple(pentagon), true);

  // ... and the skips must not blind it: move one vertex across the far side
  // and the same polygon must come out non-simple.
  const crossed = [[0, 0], [10, 0], [13, 8], [5, -6], [-3, 8]];
  assert.strictEqual(geometry.isSimple(crossed), false);
});
