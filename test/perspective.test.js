const { test } = require('node:test');
const assert = require('node:assert/strict');
const { plan, warp } = require('../src/perspective.js');

function gradient(width, height) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([i % width, Math.floor(i / width), 0, 255], i * 4);
  return { width, height, data };
}

test('full frame and rectangular crop preserve exact pixel centers', () => {
  const src = gradient(64, 48);
  assert.deepEqual(warp(src, plan([[0,0],[64,0],[64,48],[0,48]])), src.data);
  const crop = warp(src, plan([[10,5],[40,5],[40,30],[10,30]]));
  assert.deepEqual([...crop.slice(0, 4)], [10,5,0,255]);
  assert.deepEqual([...crop.slice(-4)], [39,29,0,255]);
});

test('trapezoid center maps to the intersection of the diagonals', () => {
  const map = plan([[30,0],[90,0],[120,90],[0,90]]);
  const result = warp(gradient(120, 90), { ...map, width: 3, height: 3 });
  assert.ok(Math.abs(result[16] - 59.5) <= 0.5);
  assert.ok(Math.abs(result[17] - 29.5) <= 0.5);
});

test('refuses folded, collapsed and concave frames and bounds output size', () => {
  for (const corner of [[0,0], [15,15], [40,-1], [0,60]]) {
    assert.throws(() => plan([[0,0],[60,0],corner,[0,60]]));
  }
  const map = plan([[0,0],[4096,0],[4096,2048],[0,2048]]);
  assert.deepEqual([map.width, map.height], [2048,1024]);
});
