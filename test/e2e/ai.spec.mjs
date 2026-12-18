import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { open, loadImage, at, drawPolygon } from './helpers.mjs';

async function start(page) {
  await page.click('[data-mode=ai]');
  const prompt = await page.inputValue('#ai-prompt');
  return JSON.parse(prompt.split('\n').at(-1));
}

async function download(page, selector) {
  const [file] = await Promise.all([page.waitForEvent('download'), page.click(selector)]);
  return readFile(await file.path());
}

test('offline request exports only the source image with a grid, supports both languages and manual copy', async ({ page }) => {
  const requests = [];
  page.on('request', r => { if (/^https?:/.test(r.url())) requests.push(r.url()); });
  const errors = await open(page);
  await page.click('#demo');
  await start(page);
  await page.selectOption('#ai-type','anatomy');
  await expect(page.locator('#ai-prompt')).toHaveValue(/Анатомічна модель/);
  await page.selectOption('#ai-language','en');
  await expect(page.locator('#ai-prompt')).toHaveValue(/Anatomical model/);
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
  await page.click('#ai-copy');
  await expect(page.locator('#ai-status')).toContainText('вручну');
  const png = await download(page, '#ai-image');
  expect(png.subarray(1,4).toString()).toBe('PNG');
  expect(await page.evaluate(async encoded => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + encoded;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img,0,0);
    const pixel = (x,y) => [...ctx.getImageData(x,y,1,1).data];
    return [img.width,img.height,pixel(120,135),pixel(96,1)[0] < 255];
  }, png.toString('base64'))).toEqual([960,620,[238,243,245,255],true]);
  expect(requests).toEqual([]);
  expect(errors).toEqual([]);
});

test('manual seed refines to a contour without changing the project, even after failed replacement', async ({ page }) => {
  const errors = await open(page);
  await loadImage(page);
  const before = await page.evaluate(() => JSON.stringify(CamioEditor.app.state.project));
  const draft = await start(page);
  draft.suggestions = [{ label:'Кут', description:'<img src=x onerror=alert(1)>', seed:[0.02,0.02] },
    { label:'Другий кут', seed:[0.99,0.99] }];
  await page.click('#ai-response');
  await page.fill('#ai-raw',JSON.stringify(draft));
  await page.click('#ai-import');
  await expect(page.locator('#ai-text')).toHaveValue(draft.suggestions[0].description);
  await expect(page.locator('#ai img')).toHaveCount(0);
  await page.click('#ai-outline');
  expect(await page.evaluate(() => CamioEditor.app.state.draft.region.polygon)).toEqual([[40,0],[40,30],[0,30],[0,0]]);
  await page.selectOption('#ai-list','1');
  expect(await page.evaluate(() => CamioEditor.app.state.draft)).toBeNull();
  await page.click('#ai-outline');
  expect(await page.evaluate(() => CamioEditor.app.state.draft.region.polygon)).toContainEqual([800,600]);
  await page.fill('#ai-raw','{}');
  await page.click('#ai-import');
  await expect(page.locator('#ai-status')).toContainText('Попередню чернетку');
  expect(JSON.parse(await download(page,'#ai-save')).suggestions[0]).toMatchObject(
    { ...draft.suggestions[0], contour: [[0.05,0],[0.05,0.05],[0,0.05],[0,0]] });
  expect(await page.evaluate(() => JSON.stringify(CamioEditor.app.state.project))).toEqual(before);
  await page.click('[data-mode=zones]');
  await page.click('[data-mode=ai]');
  await expect(page.locator('#ai-list option')).toHaveCount(2);
  expect(errors).toEqual([]);
});

test('file import protects existing zones, stays out of exports and resets with the map', async ({ page }) => {
  const errors = await open(page);
  await page.click('#demo');
  const draft = await start(page);
  draft.suggestions = [{label:'PRIVATE_DRAFT',seed:[0.2,0.3]}];
  const upload = () => page.setInputFiles('#ai-file', { name:'result.json', mimeType:'application/json', buffer: Buffer.from(JSON.stringify(draft)) });
  await page.click('#ai-response');
  await upload();
  await page.click('#ai-outline');
  await expect(page.locator('#ai-result')).toContainText('поза наявними зонами');
  for (const file of [await download(page,'#save-project'), await page.evaluate(async () => {
    const file = await CamioEditor.webExport.build(CamioEditor.app.state);
    const zip = await CamioEditor.zip.open(file);
    return new TextDecoder().decode(await zip.read('data.json',1024*1024));
  })]) expect(file.toString()).not.toContain('PRIVATE_DRAFT');
  const files = [];
  const collect = d => files.push(d);
  page.on('download', collect);
  await page.click('#export-all');
  await expect.poll(() => files.length).toBe(4);
  page.off('download', collect);
  const json = files.filter(d => d.suggestedFilename().endsWith('.json'));
  expect(json).toHaveLength(2);
  for (const d of json) expect(await readFile(await d.path(), 'utf8')).not.toContain('PRIVATE_DRAFT');
  page.once('dialog', d => d.accept());
  await loadImage(page);
  await expect(page.locator('#title')).toHaveText('test-map');
  await start(page);
  await page.click('#ai-response');
  await expect(page.locator('#ai-raw')).toHaveValue('');
  await upload();
  await expect(page.locator('#ai-status')).toContainText('imageId');
  await expect(page.locator('#ai-preview')).toBeHidden();
  expect(errors).toEqual([]);
});

test('v2 contours show on the map, can be replaced by color and never change the project', async ({ page }) => {
  const errors = await open(page);
  await loadImage(page);
  const before = await page.evaluate(() => JSON.stringify(CamioEditor.app.state.project));
  const reply = await start(page);
  expect(reply.version).toBe(2);
  reply.suggestions = [
    { label: 'Кут', seed: [0.02,0.02], contour: [[0,0],[0.1,0],[0.1,0.1],[0,0.1]] },
    { label: 'Коридор', seed: [0.5,0.5], line: [[0.2,0.5],[0.8,0.5]], width: 0.05 },
    { label: 'Хибний', seed: [0.5,0.2], contour: [[0,0],[1,1],[1,0],[0,1]] },
    { label: 'Лише точка', seed: [0.5,0.2] },
  ];
  await page.click('#ai-response');
  await page.fill('#ai-raw', JSON.stringify(reply));
  await page.click('#ai-import');
  const polygon = () => page.evaluate(() => CamioEditor.app.state.draft?.region.polygon ?? null);
  const corner = [[0,0],[80,0],[80,60],[0,60]];
  expect(await polygon()).toEqual(corner);
  await expect(page.locator('#ai-result')).toContainText('від AI');
  await page.click('#ai-outline');
  expect(await polygon()).not.toEqual(corner);
  await page.click('#ai-contour');
  expect(await polygon()).toEqual(corner);

  await page.selectOption('#ai-list', '1');
  expect(await polygon()).toEqual([[160,320],[640,320],[640,280],[160,280]]);
  // The outline of an unselected suggestion stays visible.
  const purple = await page.evaluate(() => {
    const { view } = CamioEditor.app.state, canvas = document.getElementById('canvas');
    const x = Math.round(view.offsetX + 80 * view.scale), y = Math.round(view.offsetY + 45 * view.scale);
    const { data } = canvas.getContext('2d').getImageData(x - 2, y, 5, 1);
    return [0,4,8,12,16].some(i => data[i + 2] - data[i + 1] > 60);
  });
  expect(purple).toBe(true);

  await page.selectOption('#ai-list', '2');
  await expect(page.locator('#ai-result')).toContainText('перетинає себе');
  await expect(page.locator('#ai-accept')).toBeDisabled();
  await page.selectOption('#ai-list', '3');
  await expect(page.locator('#ai-contour')).toBeHidden();
  await expect(page.locator('#ai-result')).toContainText('Додайте контур');
  expect(await polygon()).toBeNull();

  await page.selectOption('#ai-list', '0');
  await page.click('#ai-request');
  expect(await polygon()).toBeNull();
  await page.click('[data-mode=zones]');
  await page.click('[data-mode=ai]');
  await page.click('#ai-response');
  expect(await polygon()).toEqual(corner);
  expect(JSON.parse(await download(page, '#ai-save')).suggestions[1].line).toEqual(reply.suggestions[1].line);
  expect(await page.evaluate(() => JSON.stringify(CamioEditor.app.state.project))).toEqual(before);
  expect(errors).toEqual([]);
});

const rect = (a, b, c, d, w = 960, h = 620) => [[a,b],[c,b],[c,d],[a,d]].map(([x,y]) => [x / w, y / h]);

async function importReply(page, suggestions) {
  const reply = await start(page);
  await page.click('#ai-response');
  await page.fill('#ai-raw', JSON.stringify({ ...reply, suggestions }));
  await page.click('#ai-import');
  await expect(page.locator('#ai-status')).toContainText('Пропозицій у чернетці — ' + suggestions.length);
}
const labels = page => page.evaluate(() => CamioEditor.app.state.project.zones.map(z => z.label));
const DEMO = ['Рецепція', 'Консультації', 'Каса', 'Паспортні послуги'];

test('only a corrected and accepted suggestion reaches the saved project and both exports', async ({ page }) => {
  const errors = await open(page);
  await page.click('#demo');
  await page.waitForFunction(() => !!CamioEditor.app.state.project);
  await page.evaluate(() => {
    const { project } = CamioEditor.app.state;
    project.audio.recordings = [{ name: 'old.wav', url: 'data:audio/wav;base64,AAAA' }];
    project.zones[2].recording = 0;
    CamioEditor.app.notify();
  });
  const old = await page.evaluate(() => JSON.stringify([CamioEditor.app.state.project.zones, CamioEditor.app.state.project.graph]));
  await importReply(page, [
    { label: 'Коридр', seed: [0.5,0.5], contour: rect(50,275,910,345) },
    { label: 'REJECTED', seed: [0.5,0.9], contour: rect(440,560,530,600) },
    { label: 'PENDING', seed: [0.1,0.95], contour: rect(50,560,200,600) },
  ]);
  await page.fill('#ai-label', 'Коридор');
  await page.fill('#ai-text', 'Широкий прохід');
  await page.dblclick('#ai-accept');
  expect(await labels(page)).toEqual(['Коридор', ...DEMO]);
  await page.selectOption('#ai-list', '1');
  await page.click('#ai-reject');
  await expect(page.locator('#ai-count')).toHaveText('○ На перевірці — 1 · ✓ Підтверджено — 1 · ✕ Відхилено — 1');
  await expect(page.locator('#ai-list option').nth(0)).toContainText('підтверджено');

  await page.click('#undo');
  await page.click('#undo');
  expect(await labels(page)).toEqual(DEMO);
  await expect(page.locator('#ai-count')).toHaveText('○ На перевірці — 3 · ✓ Підтверджено — 0 · ✕ Відхилено — 0');
  await expect(page.locator('#ai-list option').nth(0)).toContainText('Коридор');
  await page.click('#redo');
  await page.click('#redo');
  expect(await labels(page)).toEqual(['Коридор', ...DEMO]);
  await expect(page.locator('#ai-count')).toHaveText('○ На перевірці — 1 · ✓ Підтверджено — 1 · ✕ Відхилено — 1');

  const saved = await download(page, '#save-project');
  await page.reload();
  await page.setInputFiles('#open-project', { name: 'saved.json', mimeType: 'application/json', buffer: saved });
  await expect(page.locator('#zone-list input')).toHaveCount(5);
  expect(await page.evaluate(() => {
    const { zones, graph } = CamioEditor.app.state.project;
    return JSON.stringify([zones.slice(1), graph]);
  })).toBe(old);
  const web = await page.evaluate(async () => {
    CamioEditor.app.state.project.audio.recordings = undefined;
    delete CamioEditor.app.state.project.zones[3].recording;
    const zip = await CamioEditor.zip.open(await CamioEditor.webExport.build(CamioEditor.app.state));
    return new TextDecoder().decode(await zip.read('data.json', 1024 * 1024));
  });
  const files = [];
  page.on('download', d => files.push(d));
  await page.click('#export-all');
  await expect.poll(() => files.length).toBe(4);
  const native = files.find(d => /\.json$/.test(d.suggestedFilename()) && !d.suggestedFilename().includes('project'));
  for (const text of [saved.toString(), web, await readFile(await native.path(), 'utf8')]) {
    expect(text).toContain('Коридор');
    expect(text).not.toMatch(/REJECTED|PENDING|suggestions|zoneId/);
  }
  expect(errors).toEqual([]);
});

test('nested suggestions stay reachable in any order while existing zones keep their pixels', async ({ page }) => {
  await open(page);
  await page.click('#demo');
  await importReply(page, [
    { label: 'Увесь поверх', seed: [0.5,0.5], contour: rect(0,0,960,620) },
    { label: 'Стіл', seed: [0.5,0.5], contour: rect(450,290,510,330) },
    { label: 'Дубль', seed: [0.2,0.3], contour: rect(60,100,400,260) },
  ]);
  await page.click('#ai-accept');
  await page.click('#ai-next');
  await expect(page.locator('#ai-label')).toHaveValue('Стіл');
  // Color selection works inside an accepted AI zone. Here it floods the white
  // floor, which would silence that zone.
  await page.click('#ai-outline');
  await expect(page.locator('#ai-result')).toContainText('закриє «Увесь поверх»');
  await expect(page.locator('#ai-accept')).toBeDisabled();
  await page.click('#ai-contour');
  await page.click('#ai-accept');
  expect(await labels(page)).toEqual(['Увесь поверх', 'Стіл', ...DEMO]);
  await page.click('#ai-next');
  await expect(page.locator('#ai-result')).toContainText('вже займає «Рецепція»');
  await expect(page.locator('#ai-accept')).toBeDisabled();
  expect(await page.evaluate(() => {
    const { project } = CamioEditor.app.state, { data } = CamioEditor.raster.rasterize(project);
    return [[100,150],[480,310],[480,450]].map(([x,y]) => {
      const i = 4 * (y * 960 + x);
      return project.zones.find(z => z.color.join() === [...data.slice(i, i + 3)].join())?.label;
    });
  })).toEqual(['Рецепція', 'Стіл', 'Увесь поверх']);

  // A deleted zone frees its suggestion, even when the next zone gets the same ID.
  await page.click('[data-mode=labels]');
  page.once('dialog', d => d.accept());
  await page.click('[aria-label="Видалити zone-6"]');
  await page.click('[data-mode=zones]');
  await drawPolygon(page, [[440,560],[530,560],[530,600],[440,600]]);
  expect(await page.evaluate(() => CamioEditor.app.state.project.zones.at(-1).id)).toBe('zone-6');
  await page.click('[data-mode=ai]');
  await expect(page.locator('#ai-list option').nth(1)).toContainText('на перевірці');
});

test('a contour and a point can be corrected on the map and undone one step at a time', async ({ page }) => {
  await open(page);
  await loadImage(page);
  await importReply(page, [
    { label: 'Без меж', seed: [0.5,0.5] },
    { label: 'Квадрат', seed: [0.25,0.25], contour: rect(100,100,300,200,800,600) },
  ]);
  const polygon = () => page.evaluate(() => CamioEditor.app.state.draft?.region.polygon ?? null);
  await expect(page.locator('#ai-accept')).toBeDisabled();
  await page.click('#ai-draw');
  await page.keyboard.press('Escape');
  await expect(page.locator('#ai-draw')).toHaveAttribute('aria-pressed', 'false');
  await page.click('#ai-draw');
  await drawPolygon(page, [[400,300],[600,300],[600,500]]);
  expect((await polygon()).map(p => p.map(Math.round))).toEqual([[400,300],[600,300],[600,500]]);
  await expect(page.locator('#ai-result')).toContainText('вручну');
  expect(await labels(page)).toEqual([]);

  await page.click('#ai-seed');
  let p = await at(page, 580, 350);
  await page.mouse.click(p.x, p.y);
  const seed = await page.evaluate(() => CamioEditor.app.state.ai.data.suggestions[0].seed);
  expect(seed[0]).toBeCloseTo(580 / 800, 2);
  expect(seed[1]).toBeCloseTo(350 / 600, 2);

  p = await at(page, 200, 150);
  await page.mouse.click(p.x, p.y);
  await expect(page.locator('#ai-label')).toHaveValue('Квадрат');
  p = await at(page, 300, 200);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  p = await at(page, 340, 240);
  await page.mouse.move(p.x, p.y, { steps: 4 });
  await page.mouse.up();
  expect((await polygon()).map(q => q.map(Math.round))).toEqual([[100,100],[300,100],[340,240],[100,200]]);
  await page.focus('#ai-accept');
  await page.keyboard.press('Enter');
  expect(await labels(page)).toEqual(['Квадрат']);
  await expect(page.locator('#ai-next')).toBeFocused();

  await page.click('#undo');
  expect(await labels(page)).toEqual([]);
  expect((await polygon()).map(q => q.map(Math.round))[2]).toEqual([340,240]);
  await page.click('#undo');
  expect(await polygon()).toEqual([[100,100],[300,100],[300,200],[100,200]]);
});

test('corrections travel through a saved draft without decisions', async ({ page }) => {
  await open(page);
  await loadImage(page);
  await importReply(page, [{ label: 'Перша', seed: [0.2,0.2], contour: rect(100,100,300,200,800,600) },
    { label: 'Друга', seed: [0.7,0.7], contour: rect(500,400,700,500,800,600) }]);
  await page.fill('#ai-label', 'Виправлена');
  await page.click('#ai-accept');
  await page.click('#ai-next');
  const downloads = [];
  page.on('download', d => downloads.push(d));
  await page.dblclick('#ai-accept');
  await expect(page.locator('#ai-next')).toHaveText('Усе перевірено');
  await page.click('#undo');
  expect(downloads).toEqual([]);
  await page.selectOption('#ai-list', '0');
  const file = await download(page, '#ai-save');
  expect(file.toString()).not.toMatch(/accepted|zoneId|own/);
  await page.setInputFiles('#ai-file', { name: 'draft.json', mimeType: 'application/json', buffer: file });
  await expect(page.locator('#ai-count')).toContainText('На перевірці — 2');
  await expect(page.locator('#ai-label')).toHaveValue('Виправлена');
  await expect(page.locator('#ai-result')).toContainText('закриє «Виправлена»');
  // Undo goes back past the import to the decisions of the previous list.
  await page.click('#undo');
  await expect(page.locator('#ai-count')).toContainText('Підтверджено — 1');
});

async function textsReply(page) {
  await page.click('[data-mode=ai]');
  await page.selectOption('#ai-task', 'texts');
  const prompt = await page.inputValue('#ai-prompt');
  return { prompt, example: JSON.parse(prompt.split('\n').at(-1)) };
}

test('described texts reach the project only field by field, with undo and both exports', async ({ page }) => {
  const errors = await open(page);
  await page.click('#demo');
  const { prompt, example } = await textsReply(page);
  await expect(page.locator('#ai-type-field')).toBeHidden();
  await expect(page.locator('#ai-sent')).toContainText('зон: 4');
  expect(prompt).toContain('Рецепція');
  expect(prompt).toContain('українською');
  expect(prompt).not.toMatch(/waypoint|pixelsPerCm/);
  const before = await page.evaluate(() => JSON.stringify(CamioEditor.app.state.project));
  const reply = { ...example, overview: 'Перший поверх ЦНАП.', zones: [
    { id: 'zone-1', label: 'Рецепція й черга', description: 'Стійка ліворуч від входу.' },
    { id: 'zone-2', label: 'Нова назва, яку не беремо', description: '' },
  ] };
  await page.click('#ai-response');
  await page.fill('#ai-raw', JSON.stringify(reply));
  await page.click('#ai-import');
  await expect(page.locator('#ai-texts option')).toHaveCount(3);
  await expect(page.locator('#ai-preview')).toBeHidden();
  expect(await page.evaluate(() => JSON.stringify(CamioEditor.app.state.project))).toEqual(before);

  // The overview first: nothing is there yet, so the button adds.
  await expect(page.locator('#ai-take-overview')).toHaveText('Додати');
  await page.click('#ai-take-overview');
  await page.selectOption('#ai-texts', '1');
  expect(await page.evaluate(() => CamioEditor.app.state.selectedZoneId)).toBe('zone-1');
  await expect(page.locator('#ai-take-label')).toHaveText('Замінити');
  await page.fill('#ai-text-description', 'Стійка праворуч від входу.');
  await page.click('#ai-take-label');
  await page.selectOption('#ai-texts', '1');
  await page.click('#ai-take-description');
  let project = await page.evaluate(() => CamioEditor.app.state.project);
  expect(project.audio.mapDescriptionText).toBe('Перший поверх ЦНАП.');
  expect(project.zones[0]).toMatchObject({ label: 'Рецепція й черга', description: 'Стійка праворуч від входу.' });
  expect(project.zones[1].label).toBe('Консультації');

  // One undo step per accepted field. The review follows.
  await page.click('#undo');
  project = await page.evaluate(() => CamioEditor.app.state.project);
  expect(project.zones[0].description || '').toBe('');
  expect(project.zones[0].label).toBe('Рецепція й черга');
  await page.selectOption('#ai-texts', '1');
  await expect(page.locator('#ai-take-description')).toBeEnabled();
  await page.click('#redo');

  // Only accepted texts reach the native model, the project file and the package.
  const downloads = [];
  page.on('download', d => downloads.push(d));
  await page.click('#export-all');
  await expect.poll(() => downloads.length).toBe(4);
  const modelFile = downloads.find(d => /\.json$/.test(d.suggestedFilename()) && !d.suggestedFilename().includes('project'));
  const { model } = JSON.parse(await readFile(await modelFile.path(), 'utf8'));
  expect(model.mapDescriptionText).toBe('Перший поверх ЦНАП.');
  expect(model.hotspots[0]).toMatchObject({ textDescription: 'Рецепція й черга', detailText: 'Стійка праворуч від входу.' });
  expect(model.hotspots[1].textDescription).toBe('Консультації');
  const [native] = await Promise.all([page.waitForEvent('download'), page.click('#save-project')]);
  const saved = JSON.parse(await readFile(await native.path(), 'utf8'));
  expect(saved.audio.mapDescriptionText).toBe('Перший поверх ЦНАП.');
  expect(saved.zones.map(z => z.label)).toEqual(['Рецепція й черга', 'Консультації', 'Каса', 'Паспортні послуги']);
  expect(JSON.stringify(saved)).not.toContain('Нова назва');
  await page.click('#choose-format');
  const [web] = await Promise.all([page.waitForEvent('download'), page.click('#export-web')]);
  const packaged = await readFile(await web.path());
  await page.reload();
  await page.setInputFiles('#import-map', { name: 'out.camio', mimeType: 'application/zip', buffer: packaged });
  await expect(page.locator('#zone-list input')).toHaveCount(4);
  project = await page.evaluate(() => CamioEditor.app.state.project);
  expect(project.audio.mapDescriptionText).toBe('Перший поверх ЦНАП.');
  expect(project.zones[0]).toMatchObject({ label: 'Рецепція й черга', description: 'Стійка праворуч від входу.' });
  expect(project.zones[1].label).toBe('Консультації');
  expect(errors).toEqual([]);
});

test('a text reply for an unknown zone is refused whole, and zone suggestions stay reachable', async ({ page }) => {
  const errors = await open(page);
  await page.click('#demo');
  const { example } = await textsReply(page);
  await page.click('#ai-response');
  await page.fill('#ai-raw', JSON.stringify({ ...example, zones: [{ id: 'zone-77', label: 'Ні', description: '' }] }));
  await page.click('#ai-import');
  await expect(page.locator('#ai-status')).toContainText('zone-77');
  await expect(page.locator('#ai-texts')).toHaveCount(0);

  // Both reviews can exist. The view select switches between them.
  await page.fill('#ai-raw', JSON.stringify({ ...example, zones: [{ id: 'zone-3', label: 'Каса №1', description: '' }] }));
  await page.click('#ai-import');
  await page.click('#ai-request');
  await page.selectOption('#ai-task', 'zones');
  const zones = JSON.parse((await page.inputValue('#ai-prompt')).split('\n').at(-1));
  zones.suggestions = [{ label: 'Кут', description: '', seed: [0.02, 0.02] }];
  await page.click('#ai-response');
  await page.fill('#ai-raw', JSON.stringify(zones));
  await page.click('#ai-import');
  await expect(page.locator('#ai-list option')).toHaveCount(1);
  await page.selectOption('#ai-view', 'texts');
  await expect(page.locator('#ai-texts option')).toHaveCount(2);
  await expect(page.locator('#ai-list')).toHaveCount(0);
  expect(errors).toEqual([]);
});

const pngSize = (page, data) => page.evaluate(async src => {
  const img = new Image();
  img.src = src;
  await img.decode();
  return [img.width, img.height];
}, data);

test('an area reply lands in its own area, replaces only untouched suggestions there, and undoes', async ({ page }) => {
  const errors = await open(page);
  await loadImage(page);
  await drawPolygon(page, [[300,250],[500,250],[500,350]]);
  const before = await page.evaluate(() => JSON.stringify(CamioEditor.app.state.project));
  expect(JSON.parse(before).zones).toHaveLength(1);
  const whole = await start(page);
  await page.selectOption('#ai-task', 'texts');
  await expect(page.locator('#ai-area-field')).toBeHidden();
  await page.selectOption('#ai-task', 'zones');
  whole.suggestions = [{ label: 'Зовні', description: '', seed: [0.02,0.02] }, { label: 'Стара в центрі', description: '', seed: [0.5,0.5] }];
  await page.click('#ai-response');
  await page.fill('#ai-raw', JSON.stringify(whole));
  await page.click('#ai-import');
  await page.click('#ai-request');
  await expect(page.locator('#ai-whole')).toBeHidden();
  for (let i = 0; i < 3; i++) await page.click('#zoom-in');
  await page.click('#ai-area');
  const area = await page.evaluate(() => CamioEditor.app.state.ai.area);
  const [x0, y0, x1, y1] = area, w = x1 - x0, h = y1 - y0;
  expect(x0 > 0 && y0 > 0 && x1 < 800 && y1 < 600).toBe(true);
  await expect(page.locator('#ai-area-text')).toContainText(w + ' × ' + h);
  const reply = JSON.parse((await page.inputValue('#ai-prompt')).split('\n').at(-1));
  expect(reply.imageId).toBe(whole.imageId + '@' + area.join(','));
  const png = await download(page, '#ai-image');
  expect(await pngSize(page, 'data:image/png;base64,' + png.toString('base64'))).toEqual([w * 2, h * 2]);

  // The person goes back to the whole map before the reply arrives.
  await page.click('#ai-whole');
  await expect(page.locator('#ai-prompt')).toHaveValue(new RegExp('"imageId":"' + whole.imageId + '"'));
  reply.suggestions = [{ label: 'Нова', description: '', seed: [0.5,0.5], contour: [[0.25,0.25],[0.75,0.25],[0.75,0.75],[0.25,0.75]] }];
  await page.click('#ai-response');
  await page.fill('#ai-raw', JSON.stringify(reply));
  await page.click('#ai-import');
  await expect(page.locator('#ai-status')).toContainText('Нових пропозицій в області — 1');
  await expect(page.locator('#ai-label')).toHaveValue('Нова');
  expect(await page.evaluate(() => JSON.stringify(CamioEditor.app.state.project))).toEqual(before);
  const labels = () => page.locator('#ai-list option').allTextContents();
  expect(await labels()).toEqual(['○ 1. Зовні — на перевірці', '○ 2. Нова — на перевірці']);
  expect(await page.evaluate(() => CamioEditor.app.state.draft.region.polygon)).toEqual(
    [[x0 + w / 4, y0 + h / 4], [x0 + 3 * w / 4, y0 + h / 4], [x0 + 3 * w / 4, y0 + 3 * h / 4], [x0 + w / 4, y0 + 3 * h / 4]]
      .map(p => p.map(v => Math.round(v * 100) / 100)));
  await page.click('#undo');
  expect(await labels()).toEqual(['○ 1. Зовні — на перевірці', '○ 2. Стара в центрі — на перевірці']);
  expect(errors).toEqual([]);
});
