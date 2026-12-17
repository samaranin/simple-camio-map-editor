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
