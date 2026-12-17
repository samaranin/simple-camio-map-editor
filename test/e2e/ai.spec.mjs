import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { open, loadImage } from './helpers.mjs';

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
  await expect(page.locator('#ai-description')).toHaveText(draft.suggestions[0].description);
  await expect(page.locator('#ai-description img')).toHaveCount(0);
  await page.click('#ai-outline');
  expect(await page.evaluate(() => CamioEditor.app.state.draft.region.count)).toBe(1200);
  await page.selectOption('#ai-list','1');
  expect(await page.evaluate(() => CamioEditor.app.state.draft)).toBeNull();
  await page.click('#ai-outline');
  expect(await page.evaluate(() => CamioEditor.app.state.draft.region.polygon)).toContainEqual([800,600]);
  await page.fill('#ai-raw','{}');
  await page.click('#ai-import');
  await expect(page.locator('#ai-status')).toContainText('Попередню чернетку');
  expect(JSON.parse(await download(page,'#ai-save')).suggestions[0]).toEqual(draft.suggestions[0]);
  expect(await page.evaluate(() => JSON.stringify(CamioEditor.app.state.project))).toEqual(before);
  await page.click('[data-mode=zones]');
  await page.click('[data-mode=ai]');
  await expect(page.locator('#ai-list option')).toHaveCount(2);
  await expect(page.locator('#undo')).toBeDisabled();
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
  expect(await polygon()).toBeNull();
  await expect(page.locator('#ai-result')).toContainText('перетинає себе');
  await page.selectOption('#ai-list', '3');
  await expect(page.locator('#ai-contour')).toBeHidden();
  await expect(page.locator('#ai-result')).toHaveText('');

  await page.selectOption('#ai-list', '0');
  await page.click('#ai-request');
  expect(await polygon()).toBeNull();
  await page.click('[data-mode=zones]');
  await page.click('[data-mode=ai]');
  await page.click('#ai-response');
  expect(await polygon()).toEqual(corner);
  expect(JSON.parse(await download(page, '#ai-save')).suggestions[1].line).toEqual(reply.suggestions[1].line);
  expect(await page.evaluate(() => JSON.stringify(CamioEditor.app.state.project))).toEqual(before);
  await expect(page.locator('#undo')).toBeDisabled();
  expect(errors).toEqual([]);
});
