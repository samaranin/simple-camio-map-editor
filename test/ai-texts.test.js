const { test } = require('node:test');
const assert = require('node:assert/strict');
const texts = require('../src/ai-texts.js');
const exchange = require('../src/ai-exchange.js');

const square = (x, y) => [[x, y], [x + 100, y], [x + 100, y + 100], [x, y + 100]];
function project(lang) {
  return {
    image: { width: 1000, height: 500 },
    audio: { mapDescriptionText: 'Старий опис', ...(lang && { lang }) },
    zones: [
      { id: 'zone-1', label: 'Вхід', description: '', color: [1, 2, 3], polygon: square(0, 0) },
      { id: 'zone-2', label: 'Каса "А"\nнова', description: 'Ліворуч', color: [4, 5, 6], polygon: square(500, 200) },
    ],
    graph: { origin: 'entrance', nodes: [{ id: 'entrance', xy: [1, 1] }], edges: [] },
    calibration: { pixelsPerCm: 3 },
  };
}
const imageId = exchange.reference('picture');
const reply = (change = {}) => ({ version: 1, kind: 'descriptions', imageId, overview: 'Перший поверх.',
  zones: [{ id: 'zone-1', label: 'Головний вхід', description: 'Двері зі сходами.' },
    { id: 'zone-2', label: '', description: '' }], ...change });
const parse = (value, ids = ['zone-1', 'zone-2']) => texts.parse(JSON.stringify(value), imageId, ids);

test('pick sends empty descriptions or all zones, at most 100', () => {
  assert.deepEqual(texts.pick(project(), 'empty'), ['zone-1']);
  assert.deepEqual(texts.pick(project(), 'all'), ['zone-1', 'zone-2']);
  const many = project();
  many.zones = Array.from({ length: 130 }, (_, i) => ({ id: 'zone-' + (i + 1), label: '', polygon: square(0, 0) }));
  assert.equal(texts.pick(many, 'all').length, 100);
});

test('the prompt holds only IDs, texts and positions, as data, in the map language', () => {
  for (const [lang, word] of [[undefined, 'українською'], ['en-US', 'English'], ['fr-FR', 'fr-FR']]) {
    const p = project(lang);
    const prompt = texts.prompt({ project: p, imageId, ids: ['zone-1', 'zone-2'] });
    assert.ok(prompt.includes(word), lang);
    const zones = JSON.parse(prompt.split('\n').find(line => line.startsWith('[')));
    assert.deepEqual(zones, [
      { id: 'zone-1', label: 'Вхід', description: '', point: [0.05, 0.1] },
      { id: 'zone-2', label: 'Каса "А"\nнова', description: 'Ліворуч', point: [0.55, 0.5] },
    ]);
    for (const secret of ['entrance', 'Старий опис', 'pixelsPerCm']) assert.ok(!prompt.includes(secret), secret);
    // The example in the prompt is a valid reply.
    assert.equal(texts.parse(prompt.split('\n').at(-1), imageId, ['zone-1', 'zone-2']).kind, 'descriptions');
  }
});

test('parse keeps the reply fields and treats empty strings as no proposal', () => {
  const data = parse(reply());
  assert.deepEqual(data, { version: 1, kind: 'descriptions', imageId, overview: 'Перший поверх.',
    zones: [{ id: 'zone-1', label: 'Головний вхід', description: 'Двері зі сходами.' },
      { id: 'zone-2', label: '', description: '' }] });
  assert.deepEqual(texts.parse('```json\n' + JSON.stringify(reply({ zones: [] })) + '\n```', imageId, []).zones, []);
});

test('parse rejects the whole reply for a bad, unknown or repeated entry', () => {
  assert.throws(() => texts.parse('{', imageId, []));
  assert.throws(() => texts.parse('і'.repeat(exchange.maxBytes), imageId, []), /512/);
  for (const [bad, message] of [
    [reply({ imageId: 'ffffffff' }), /imageId/],
    [reply({ kind: 'zones' }), /kind/],
    [reply({ version: 2 }), /версі/],
    [reply({ overview: 'x'.repeat(2001) }), /опис/],
    [reply({ zones: [{ id: 'zone-9', label: 'a', description: '' }] }), /zone-9/],
    [reply({ zones: [{ id: 'zone-1', label: 'a', description: '' }, { id: 'zone-1', label: 'b', description: '' }] }), /zone-1/],
    [reply({ zones: [{ id: 'zone-1', label: 'x'.repeat(161), description: '' }] }), /zone-1/],
    [reply({ zones: [{ id: 'zone-1', label: 'a', description: 'x'.repeat(2001) }] }), /zone-1/],
    [reply({ zones: [{ id: 'zone-1', label: 'a\u0007', description: '' }] }), /zone-1/],
    [reply({ zones: Array(101).fill({ id: 'zone-1', label: '', description: '' }) }), /100/],
  ]) assert.throws(() => parse(bad), message);
});

test('start keeps only real proposals, and accept changes exactly one field', () => {
  const p = project();
  const before = JSON.stringify(p);
  const data = texts.start(parse(reply()), project());
  assert.deepEqual(data.items.map(item => item.target), ['overview', 'zone-1']);
  const frozen = JSON.stringify(data);

  const label = texts.accept(p, data, 1, 'label');
  assert.equal(label.zones[0].label, 'Головний вхід');
  assert.equal(label.zones[0].description, '');
  assert.equal(label.zones[1], p.zones[1]);
  assert.equal(label.overview, undefined);
  assert.deepEqual(label.data.items[1].accepted, { label: true });

  const overview = texts.accept(p, data, 0, 'overview');
  assert.equal(overview.overview, 'Перший поверх.');
  assert.equal(overview.zones, undefined);

  // Inputs never change, so undo can keep references to them.
  assert.equal(JSON.stringify(p), before);
  assert.equal(JSON.stringify(data), frozen);
  assert.throws(() => texts.accept(p, label.data, 1, 'label'), /додано/);
  assert.throws(() => texts.accept(p, data, 1, 'overview'));
});

test('an edited proposal is accepted as edited, and an empty one is refused', () => {
  const p = project();
  let data = texts.start(parse(reply()), project());
  data = texts.update(data, 1, { description: '  Нові двері.  ' });
  assert.equal(texts.accept(p, data, 1, 'description').zones[0].description, 'Нові двері.');
  assert.throws(() => texts.accept(p, texts.update(data, 1, { label: ' ' }), 1, 'label'), /порожн/);
});

test('a deleted zone cannot take a text, even when its ID comes back', () => {
  const p = project();
  const data = texts.start(parse(reply()), project());
  const without = p.zones.slice(1);
  const synced = texts.sync(data, without);
  assert.notEqual(synced, data);
  assert.ok(synced.items[1].gone);
  assert.equal(texts.sync(synced, without), synced);
  // A new zone gets the old ID after the delete.
  const reborn = { ...p, zones: [...without, { ...p.zones[0], label: 'Інша зона' }] };
  assert.throws(() => texts.accept(reborn, texts.sync(synced, reborn.zones), 1, 'label'), /видалено/);
  assert.throws(() => texts.accept({ ...p, zones: without }, data, 1, 'label'), /видалено/);
});

test('the schema asks for every field of the reply', () => {
  assert.deepEqual(texts.schema.required, ['version', 'kind', 'imageId', 'overview', 'zones']);
  assert.deepEqual(texts.schema.properties.zones.items.required, ['id', 'label', 'description']);
});

test('a proposal equal to the current text is no proposal', () => {
  const p = project();
  const data = texts.start(parse(reply({ overview: 'Старий опис', zones: [
    { id: 'zone-1', label: 'Вхід', description: 'Двері.' }, { id: 'zone-2', label: 'Каса "А"\nнова', description: 'Ліворуч' }] })), p);
  assert.deepEqual(data.items.map(item => [item.target, item.label, item.description]), [['zone-1', '', 'Двері.']]);
});

test('a name is accepted as one line', () => {
  const p = project();
  const data = texts.start(parse(reply({ zones: [{ id: 'zone-1', label: 'Головний\n вхід', description: '' }] })), p);
  assert.equal(texts.accept(p, data, 1, 'label').zones[0].label, 'Головний вхід');
});
