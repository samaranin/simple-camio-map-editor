const { test } = require('node:test');
const assert = require('node:assert/strict');
const ai = require('../src/ai-exchange.js');

const imageId = ai.reference('picture');
const zone = { label: 'Коридор', seed: [0,1], description: 'Перший поверх' };
const draft = { version: 1, imageId, suggestions: [zone] };
const parse = value => ai.parse(JSON.stringify(value), imageId);

test('each localized prompt includes a parseable versioned response', () => {
  for (const [type, names] of Object.entries(ai.types)) {
    for (const [i, lang] of ['uk','en'].entries()) {
      const prompt = ai.prompt(type, lang, imageId);
      assert.ok(prompt.includes(names[i]));
      assert.equal(ai.parse(prompt.split('\n').at(-1), imageId).suggestions.length, 2);
    }
  }
});

test('accepts fenced JSON and only copies supported fields', () => {
  const raw = JSON.stringify({ ...draft, routes: [], suggestions: [{ ...zone, confirmed: true, audio: 'bad' }] });
  assert.deepEqual(ai.parse('```json\n' + raw + '\n```', imageId), { ...draft, version: 2 });
});

test('rejects malformed, oversized, mismatched and unsupported responses', () => {
  assert.throws(() => ai.parse('{', imageId));
  assert.throws(() => ai.parse('і'.repeat(ai.maxBytes), imageId), /512/);
  for (const bad of [null, {}, { ...draft, version: 3 }, { ...draft, imageId: ai.reference('different') },
    { ...draft, suggestions: Array(301).fill(zone) }, { ...draft, suggestions: {} }]) assert.throws(() => parse(bad));
});

test('rejects the entire list when any one entry is invalid', () => {
  for (const bad of [null, {label:'  '}, {label:'x'.repeat(161)}, {description: 5}, {description:'x'.repeat(2001)},
    ...[[-0.1,0],[1,1.1],[0],['0.5',0],[NaN,0],[0,1,0]].map(seed => ({ seed }))]) {
    assert.throws(() => parse({ ...draft, suggestions: [zone, bad && {...zone,...bad}] }), /№2/);
  }
});

test('normalized coordinates use full source resolution with endpoints inside the raster', () => {
  const image = { width: 4096, height: 3072 };
  assert.deepEqual(ai.pixel([0,1], image), [0,3071]);
  assert.deepEqual(ai.pixel([1,0.5], image), [4095,1536]);
});

const square = [[0.1,0.1],[0.3,0.1],[0.3,0.2],[0.1,0.2]];
const v2 = extra => ({ ...draft, version: 2, suggestions: [{ ...zone, ...extra }] });

test('v2 keeps one shape per suggestion and v1 ignores shapes', () => {
  const line = { line: [[0,0],[1,1]], width: 0.02 };
  assert.deepEqual(parse(v2({ contour: square, extra: 1 })).suggestions[0], { ...zone, contour: square });
  assert.deepEqual(parse(v2({ contour: null, ...line })).suggestions[0], { ...zone, ...line });
  assert.deepEqual(parse(v2({ contour: null, line: null })).suggestions[0], zone);
  assert.deepEqual(parse({ ...v2({ contour: square }), version: 1 }).suggestions[0], zone);
  const once = parse(v2({ contour: square }));
  assert.deepEqual(parse(once), once);
});

test('v2 rejects malformed shapes', () => {
  for (const bad of [{ contour: square, line: square, width: 0.1 }, { contour: square.slice(0,2) }, { contour: 'x' },
    { contour: Array(201).fill([0,0]) }, { contour: [...square, [0,1.2]] }, { contour: [...square, [0,'1']] },
    { line: [[0,0]], width: 0.1 }, { line: Array(101).fill([0,0]), width: 0.1 },
    ...[undefined, 0, 0.6, '0.1'].map(width => ({ line: [[0,0],[1,1]], width }))]) {
    assert.throws(() => parse(v2(bad)), /№1/);
  }
});

test('contours scale to source pixels and drop repeated points', () => {
  const image = { width: 1000, height: 500 };
  assert.equal(ai.shape(zone, image), null);
  assert.deepEqual(ai.shape({ contour: [square[0], ...square, square[0]] }, image),
    { polygon: [[100,50],[300,50],[300,100],[100,100]], problem: '' });
});

test('lines become strips of the requested width, clamped to the map', () => {
  const image = { width: 1000, height: 500 };
  const straight = ai.shape({ line: [[0.1,0.5],[0.9,0.5]], width: 0.02 }, image);
  assert.deepEqual(straight, { polygon: [[100,260],[900,260],[900,240],[100,240]], problem: '' });
  const corner = ai.shape({ line: [[0.1,0.2],[0.5,0.2],[0.5,0.8]], width: 0.02 }, image);
  assert.equal(corner.problem, '');
  assert.deepEqual(corner.polygon, [[100,110],[490,110],[490,400],[510,400],[510,90],[100,90]]);
  const edge = ai.shape({ line: [[0,0],[1,0]], width: 0.02 }, image);
  assert.deepEqual(edge.polygon, [[0,10],[1000,10],[1000,0],[0,0]]);
  const sharp = ai.shape({ line: [[0.1,0.5],[0.9,0.5],[0.1,0.52]], width: 0.004 }, image);
  assert.ok(sharp.polygon.every(([x]) => x <= 902));
});

test('a bad contour is reported without losing the suggestion', () => {
  const image = { width: 1000, height: 500 };
  assert.match(ai.shape({ contour: [[0,0],[1,1],[1,0],[0,1]] }, image).problem, /перетинає/);
  assert.match(ai.shape({ contour: [[0,0],[0.001,0],[0,0.001]] }, image).problem, /замалий/);
  assert.match(ai.shape({ line: [[0.5,0.5],[0.5,0.5]], width: 0.1 }, image).problem, /замалий/);
});

const wide = { width: 1000, height: 500 };
const areaId = imageId + '@100,50,300,250';

test('an area reply names its part of this map', () => {
  assert.equal(ai.areaOf(imageId, imageId, wide), null);
  assert.deepEqual(ai.areaOf(areaId, imageId, wide), [100,50,300,250]);
  for (const bad of [ai.reference('other') + '@100,50,300,250', imageId + '@100,50,163,250', imageId + '@100,50,300,501',
    imageId + '@100,50,1001,250', imageId + '@100.5,50,300,250', imageId + '@300,50,100,250', imageId + '@1,2,3', 5]) {
    assert.throws(() => ai.areaOf(bad, imageId, wide), /не відповідає/);
  }
  const raw = JSON.stringify({ ...draft, imageId: areaId });
  assert.equal(ai.parse(raw, imageId, wide).imageId, areaId);
  assert.throws(() => ai.parse(raw, imageId), /не відповідає/);
});

test('an area reply moves into whole-map coordinates', () => {
  const area = [100,50,300,250];
  const reply = { version: 2, imageId: areaId, suggestions: [
    { ...zone, seed: [0,1], contour: [[0,0],[1,0],[1,1],[0,1]] },
    { ...zone, seed: [0.5,0.5], line: [[0,0.5],[1,0.5]], width: 0.1 },
    { ...zone, seed: [0.5,0.5], line: [[0.5,0.5],[0.5,0.5]], width: 0.1 },
  ] };
  const before = JSON.stringify(reply);
  const placed = ai.place(reply, imageId, area, wide);
  assert.equal(JSON.stringify(reply), before);
  assert.equal(placed.imageId, imageId);
  const [box, strip, dot] = placed.suggestions;
  assert.deepEqual(box.seed, [0.1, 0.5]);
  assert.deepEqual(box.contour, [[0.1,0.1],[0.3,0.1],[0.3,0.5],[0.1,0.5]]);
  // The width is a share of the crop: 0.1 of 200 px is 20 px.
  assert.deepEqual(ai.shape(strip, wide).polygon, [[100,160],[300,160],[300,140],[100,140]]);
  assert.equal(strip.line, undefined);
  assert.deepEqual(dot, { ...zone, seed: [0.2,0.3] });
  assert.deepEqual(ai.parse(JSON.stringify(placed), imageId), placed);
});

test('a strip at the edge of the area stays inside it', () => {
  const reply = { version: 2, imageId: areaId, suggestions: [{ ...zone, line: [[0,0],[1,0],[1,1]], width: 0.3 }] };
  const { polygon } = ai.shape(ai.place(reply, imageId, [100,50,300,250], wide).suggestions[0], wide);
  assert.ok(polygon.every(([x, y]) => x >= 100 && x <= 300 && y >= 50 && y <= 250));
});
