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
      assert.equal(ai.parse(prompt.split('\n').at(-1), imageId).suggestions.length, 1);
    }
  }
});

test('accepts fenced JSON and only copies supported fields', () => {
  const raw = JSON.stringify({ ...draft, routes: [], suggestions: [{ ...zone, confirmed: true, audio: 'bad' }] });
  assert.deepEqual(ai.parse('```json\n' + raw + '\n```', imageId), draft);
});

test('rejects malformed, oversized, mismatched and unsupported responses', () => {
  assert.throws(() => ai.parse('{', imageId));
  assert.throws(() => ai.parse('і'.repeat(ai.maxBytes), imageId), /512/);
  for (const bad of [null, {}, { ...draft, version: 2 }, { ...draft, imageId: ai.reference('different') },
    { ...draft, suggestions: Array(101).fill(zone) }, { ...draft, suggestions: {} }]) assert.throws(() => parse(bad));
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
