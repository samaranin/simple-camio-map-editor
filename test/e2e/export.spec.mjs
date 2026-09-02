import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { open, loadImage, at, drawPolygon, state } from './helpers.mjs';

/** Collect every alert the page raises, auto-accepting so the run does not stall. */
function captureDialogs(page) {
  const seen = [];
  page.on('dialog', async (d) => { seen.push(d.message()); await d.accept(); });
  return seen;
}

/** Author a complete, valid map: two labelled zones, calibration, graph, origin. */
async function authorValidMap(page) {
  await loadImage(page, 800, 600);

  await drawPolygon(page, [[40, 40], [360, 40], [360, 260], [40, 260]]);
  await drawPolygon(page, [[440, 320], [760, 320], [760, 560], [440, 560]]);

  const inputs = page.locator('#zone-list input');
  await inputs.nth(0).click();
  await page.keyboard.type('Паспортні послуги');
  await inputs.nth(1).click();
  await page.keyboard.type('Консультації');

  // calibrate: drag a line across a known distance
  await page.click('#toolbar button[data-mode="calibrate"]');
  const a = await at(page, 100, 580);
  const b = await at(page, 700, 580);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 5 });
  await page.mouse.up();
  await page.fill('#cm', '30');
  await page.click('#set-cm');

  // graph: seed both zone nodes, connect them, mark an origin
  await page.click('#toolbar button[data-mode="graph"]');
  await page.click('#seed');
  const s = await state(page);
  const n1 = await at(page, ...s.graph.nodes[0].xy);
  const n2 = await at(page, ...s.graph.nodes[1].xy);
  await page.mouse.click(n1.x, n1.y);
  await page.mouse.click(n2.x, n2.y);
  await page.mouse.click(n1.x, n1.y);
  await page.keyboard.press('o');
}

test('calibration turns a dragged line into pixels per centimetre', async ({ page }) => {
  await open(page);
  await loadImage(page, 800, 600);
  await page.click('#toolbar button[data-mode="calibrate"]');

  const a = await at(page, 100, 300);
  const b = await at(page, 700, 300);   // 600 image px
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 5 });
  await page.mouse.up();
  await page.fill('#cm', '30');
  await page.click('#set-cm');

  const c = (await state(page)).calibration;
  expect(c).not.toBeNull();
  expect(c.pixelsPerCm).toBeGreaterThan(19);   // 600px / 30cm = 20
  expect(c.pixelsPerCm).toBeLessThan(21);
});

test('a zero-length calibration line is refused, not turned into Infinity', async ({ page }) => {
  await open(page);
  const alerts = captureDialogs(page);
  await loadImage(page, 800, 600);
  await page.click('#toolbar button[data-mode="calibrate"]');

  const p = await at(page, 400, 300);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.up();
  await page.fill('#cm', '10');
  await page.click('#set-cm');

  expect(alerts.join(' ')).toMatch(/zero length/i);
  expect((await state(page)).calibration).toBeNull();
});

test('a blocking finding produces an alert and NO files at all', async ({ page }) => {
  await open(page);
  const alerts = captureDialogs(page);
  const downloads = [];
  page.on('download', (d) => downloads.push(d.suggestedFilename()));

  await authorValidMap(page);
  // break exactly one thing: empty a label
  await page.click('#toolbar button[data-mode="zones"]');
  await page.locator('#zone-list input').first().fill('');
  await page.click('#export-all');
  await page.waitForTimeout(800);

  expect(alerts.join(' ')).toMatch(/заблоковано/i);
  expect(downloads).toEqual([]);
});

test('a fully occluded zone blocks the export by name', async ({ page }) => {
  await open(page);
  const alerts = captureDialogs(page);
  const downloads = [];
  page.on('download', (d) => downloads.push(d.suggestedFilename()));

  await authorValidMap(page);
  // bury zone-1 completely under a new zone covering the whole image
  await page.click('#toolbar button[data-mode="zones"]');
  await drawPolygon(page, [[0, 0], [800, 0], [800, 600], [0, 600]]);
  await page.locator('#zone-list input').nth(2).click();
  await page.keyboard.type('Усе поле');
  await page.click('#export-all');
  await page.waitForTimeout(1200);

  expect(alerts.join(' ')).toMatch(/zone-1|pixels/i);
  expect(downloads).toEqual([]);
});

test('a valid map exports four files', async ({ page }) => {
  await open(page);
  captureDialogs(page);
  const downloads = [];
  page.on('download', (d) => downloads.push(d.suggestedFilename()));

  await authorValidMap(page);
  await page.click('#export-all');
  await page.waitForTimeout(2500);

  expect(downloads).toHaveLength(4);
  expect(downloads.some((n) => n.endsWith('.camio-project.json'))).toBe(true);
  expect(downloads.some((n) => n.endsWith('.json') && !n.includes('project'))).toBe(true);
  expect(downloads.filter((n) => n.startsWith('template.'))).toHaveLength(1);
  expect(downloads.some((n) => n.endsWith('.png') && !n.startsWith('template'))).toBe(true);
});

test('a saved project reopens after a page reload with its image and work intact', async ({ page }) => {
  await open(page);
  captureDialogs(page);
  await authorValidMap(page);

  const before = await state(page);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.click('#save-project'),
  ]);
  const saved = (await readFile(await download.path())).toString();

  // a blob: URL would be dead here; only an embedded data URI survives this
  await page.reload();
  await page.setInputFiles('#open-project', {
    name: 'saved.camio-project.json',
    mimeType: 'application/json',
    buffer: Buffer.from(saved),
  });
  await page.waitForFunction(() => !!CamioEditor.app.state.image);

  const after = await state(page);
  expect(after.zones).toHaveLength(before.zones.length);
  expect(after.zones.map((z) => z.label)).toEqual(before.zones.map((z) => z.label));
  expect(after.graph.nodes).toHaveLength(before.graph.nodes.length);
  expect(after.graph.origin).toBe(before.graph.origin);
  expect(after.calibration.pixelsPerCm).toBeCloseTo(before.calibration.pixelsPerCm, 5);
  expect(await page.evaluate(() => CamioEditor.app.state.project.image.dataUrl.startsWith('data:'))).toBe(true);
});
