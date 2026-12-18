const { test } = require('node:test');
const assert = require('node:assert/strict');
const review = require('../src/review.js');
const ai = require('../src/ai-exchange.js');
const { rasterize } = require('../src/raster.js');
const projects = require('../src/project.js');

const image = { width: 100, height: 100 };
const box = (a, b, c, d) => [[a,b],[c,b],[c,d],[a,d]];
const map = (...zones) => ({ ...projects.create({ name: 'map', width: 100, height: 100 }), zones });
const suggest = (label, ...corners) => ({ label, description: '', seed: [0.5,0.5],
  ...(corners.length && { contour: box(...corners.map(v => v / 100)) }) });
const reply = (...suggestions) => review.start({ version: 2, imageId: 'x', suggestions });
const old = { id: 'zone-4', label: 'Стара', color: [1,2,3], polygon: box(0,0,50,50), recording: 0 };

function acceptAll(project, data, order) {
  for (const i of order) {
    const result = review.accept(project, data, i);
    project = { ...project, zones: result.zones };
    data = result.data;
  }
  return { project, data };
}
const at = (project, x, y) => {
  const { data } = rasterize(project), i = 4 * (y * 100 + x), color = [...data.slice(i, i + 3)].join();
  return project.zones.find(z => z.color.join() === color)?.label;
};

test('accepting creates one normal zone and changes neither input', () => {
  const project = map(old), data = reply({ ...suggest(' Нова ', 60,60,90,90), description: 'Опис' }, suggest('Інша', 0,60,20,80));
  const before = JSON.stringify([project, data]);
  const result = review.accept(project, data, 0);
  assert.equal(JSON.stringify([project, data]), before);
  assert.equal(result.zones.length, 2);
  const { color, ...zone } = result.zones[0];
  assert.deepEqual(zone, { id: 'zone-5', label: 'Нова', description: 'Опис', polygon: box(60,60,90,90) });
  assert.notDeepEqual(color, old.color);
  assert.equal(result.zones[1], old);
  assert.deepEqual(result.data.suggestions.map(review.statusOf), ['accepted', 'pending']);
  assert.throws(() => review.accept({ ...project, zones: result.zones }, result.data, 0), /вже прийнято/);
});

test('existing zones keep every pixel and AI zones stack small on top in any order', () => {
  const data = reply(suggest('Кімната', 0,0,100,100), suggest('Стіл', 60,60,90,90), suggest('Ваза', 70,70,80,80));
  for (const order of [[0,1,2],[2,1,0],[1,0,2]]) {
    const { project } = acceptAll(map(old), data, order);
    assert.deepEqual(project.zones.map(z => z.label), ['Кімната','Стіл','Ваза','Стара']);
    assert.deepEqual([[10,10],[55,55],[65,65],[75,75]].map(p => at(project, ...p)), ['Стара','Кімната','Стіл','Ваза']);
  }
});

test('a second reply keeps the size order of zones accepted from the first', () => {
  const first = acceptAll(map(), reply(suggest('Стіл', 40,40,60,60)), [0]);
  const next = review.start(reply(suggest('Кімната', 0,0,100,100)), first.data);
  const { project } = acceptAll(first.project, next, [0]);
  assert.deepEqual(project.zones.map(z => z.label), ['Кімната','Стіл']);
});

test('duplicates are refused below existing zones and above accepted ones', () => {
  const inside = reply(suggest('Нова', 10,10,40,40));
  assert.match(review.check(map(old), inside, 0).blocked, /займає «Стара»/);
  const twice = reply(suggest('Раз', 10,10,40,40), suggest('Два', 10,10,40,40));
  const { project, data } = acceptAll(map(), twice, [0]);
  assert.match(review.check(project, data, 1).blocked, /закриє «Раз»/);
});

test('a partial overlap warns with its share and does not block', () => {
  const result = review.check(map(old), reply(suggest('Нова', 25,0,75,50)), 0);
  assert.deepEqual(result, { blocked: '', warning: 'Поверх цієї зони лежить «Стара», разом 50% площі.' });
  assert.deepEqual(review.check(map(old), reply(suggest('Поруч', 50,0,75,50)), 0), { blocked: '', warning: '' });
});

test('coverage counts overlapping covers once and respects holes', () => {
  const zone = { polygon: box(0,0,100,100) };
  const half = { polygon: box(0,0,50,100) };
  assert.equal(review.coverage(zone, [half, half]).share, 0.5);
  const ring = { polygon: box(0,0,100,100), rings: [box(25,25,75,75).reverse()] };
  assert.ok(Math.abs(review.coverage(zone, [ring]).share - 0.75) < 0.01);
  assert.equal(review.area(ring), 7500);
});

test('a missing name, missing contour and a crossed contour block acceptance', () => {
  const crossed = { ...suggest('Хибна'), region: { polygon: [[0,0],[50,50],[50,0],[0,50]], rings: [], source: 'hand' } };
  for (const [item, reason] of [[suggest(' ', 0,0,9,9), /назву/], [suggest('Без меж'), /контур/], [crossed, /перетинає/]]) {
    const data = reply(item);
    assert.match(review.check(map(), data, 0).blocked, reason);
    assert.throws(() => review.accept(map(), data, 0), reason);
  }
});

test('deleting an accepted zone returns its suggestion to review before the ID is reused', () => {
  const { project, data } = acceptAll(map(), reply(suggest('Нова', 0,0,50,50)), [0]);
  assert.equal(review.sync(data, project.zones), data);
  const synced = review.sync(data, []);
  assert.deepEqual(synced.own, []);
  assert.equal(review.statusOf(synced.suggestions[0]), 'pending');
  assert.equal(synced.suggestions[0].zoneId, undefined);
  assert.equal(review.sync(null, []), null);
});

test('a draft keeps corrections, drops decisions and opens again', () => {
  const region = { polygon: box(10,10,30,30), rings: [], source: 'hand' };
  const holes = { ...region, rings: [box(15,15,20,20)], source: 'color' };
  const data = reply({ ...suggest('Ручна', 0,0,9,9), region, status: 'accepted', zoneId: 'zone-1' },
    { ...suggest('Колір'), region: holes }, suggest('AI', 0,0,50,50));
  const { reply: saved, skipped } = review.draft(data, image);
  assert.equal(skipped, 1);
  assert.deepEqual(saved.suggestions, [suggest('Ручна', 10,10,30,30), suggest('Колір'), suggest('AI', 0,0,50,50)]);
  assert.deepEqual(ai.parse(JSON.stringify(saved), 'x'), saved);
  assert.throws(() => review.draft(reply(suggest(' ')), image), /№1/);
});

// Area runs: a non-square map and an area away from every edge.
const wide = { width: 200, height: 120 };
const area = [40,20,140,100];
const wideMap = (...zones) => ({ ...projects.create({ name: 'map', width: 200, height: 120 }), zones });
const areaReply = (...suggestions) => ai.place({ version: 2, imageId: 'x@40,20,140,100', suggestions }, 'x', area, wide);
const item = (label, seed, extra) => ({ label, description: '', seed, ...extra });

test('an area run replaces only untouched pending suggestions inside the area', () => {
  const inside = [0.5,0.5], outside = [0.1,0.1];
  let data = review.start({ version: 2, imageId: 'x', suggestions: [
    item('Стара всередині', inside), item('Зовні', outside), item('Виправлена', inside),
    item('Відхилена', inside), item('Прийнята', inside),
  ] });
  data = review.update(data, 2, { label: 'Виправлена людиною' });
  data = review.update(data, 3, { status: 'rejected' });
  const project = wideMap();
  data = review.accept({ ...project, zones: [] }, review.update(data, 4, { region: { polygon: box(60,30,80,50), rings: [], source: 'hand' } }), 4).data;
  const before = JSON.stringify(data);
  const merged = review.merge(data, areaReply(item('Нова', [0.5,0.5])), area, wide);
  assert.equal(JSON.stringify(data), before);
  assert.deepEqual(merged.suggestions.map(s => s.label), ['Зовні', 'Виправлена людиною', 'Відхилена', 'Прийнята', 'Нова']);
  assert.deepEqual(merged.own, data.own);
  assert.equal(merged.imageId, 'x');
  assert.equal(review.merge(null, areaReply(item('Перша', [0,0])), area, wide).suggestions.length, 1);
});

test('a second run on the same area leaves nothing of the first, corners included', () => {
  const corners = [[0,0],[1,0],[1,1],[0,1]].map((seed, i) => item('Кут ' + i, seed));
  const first = review.merge(null, areaReply(...corners), area, wide);
  const second = review.merge(first, areaReply(item('Друга', [0.5,0.5])), area, wide);
  assert.deepEqual(second.suggestions.map(s => s.label), ['Друга']);
});

test('a merge over 300 suggestions is refused', () => {
  const many = n => Array.from({ length: n }, () => item('Зона', [0,0]));
  const full = review.merge(null, areaReply(...many(250)), area, wide);
  const outside = review.start({ version: 2, imageId: 'x', suggestions: many(250).map(s => ({ ...s, seed: [0.01,0.01] })) });
  assert.equal(review.merge(full, areaReply(...many(100)), area, wide).suggestions.length, 100);
  assert.throws(() => review.merge(outside, areaReply(...many(51)), area, wide), /300/);
});

test('a merged draft opens again as a whole-map draft without review marks', () => {
  const merged = review.merge(null, areaReply(item('Смуга', [0.5,0], { line: [[0,0],[1,0]], width: 0.1 })), area, wide);
  const { reply: saved } = review.draft(review.update(merged, 0, { label: 'Смуга 1' }), wide);
  assert.equal(saved.imageId, 'x');
  assert.equal(JSON.stringify(saved).includes('touched'), false);
  assert.deepEqual(ai.parse(JSON.stringify(saved), 'x'), saved);
});

test('accepting the contours that AI sent for an area keeps every pixel outside it', () => {
  const project = wideMap(
    { id: 'zone-1', label: 'Ліворуч', color: [1,2,3], polygon: box(0,0,60,120) },
    { id: 'zone-2', label: 'Праворуч', color: [4,5,6], polygon: box(120,0,200,120) });
  const data = review.merge(null, areaReply(
    item('Уся область', [0.5,0.5], { contour: [[0,0],[1,0],[1,1],[0,1]] }),
    item('Край', [0.5,1], { line: [[0,1],[1,1]], width: 0.3 })), area, wide);
  const before = JSON.stringify(project);
  const result = acceptAll(project, data, [0, 1]).project;
  assert.equal(JSON.stringify(project), before);
  const [old, next] = [project, result].map(p => rasterize(p).data);
  let changed = 0;
  for (let y = 0; y < 120; y++) for (let x = 0; x < 200; x++) {
    const i = 4 * (y * 200 + x), same = old.slice(i, i + 4).join() === next.slice(i, i + 4).join();
    if (x >= 40 && x < 140 && y >= 20 && y < 100) changed += !same;
    else assert.ok(same, 'pixel ' + x + ',' + y);
  }
  assert.ok(changed > 0);
});
