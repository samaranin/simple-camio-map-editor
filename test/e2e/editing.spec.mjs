import { test, expect } from '@playwright/test';
import { open, loadImage, at, drawPolygon, state } from './helpers.mjs';

test.afterEach(async ({ page }) => {
  expect(await page.pageErrors()).toEqual([]);
});

async function demo(page) {
  await open(page);
  await page.click('#demo');
  await page.waitForSelector('#zone-list input');
}

async function drag(page, from, to) {
  const a = await at(page, ...from);
  const b = await at(page, ...to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await page.mouse.up();
}

test('wheel keeps the pixel under the cursor and pan does not change calibration', async ({ page }) => {
  await demo(page);
  const before = await state(page);
  const cursor = await at(page, 280, 180);
  await page.mouse.move(cursor.x, cursor.y);
  await page.mouse.wheel(0, -120);
  await expect.poll(async () => (await state(page)).view.scale).toBeGreaterThan(before.view.scale);
  const anchor = await at(page, 280, 180);
  expect(Math.abs(anchor.x - cursor.x)).toBeLessThan(1);
  expect(Math.abs(anchor.y - cursor.y)).toBeLessThan(1);
  await page.click('[data-mode=pan]');
  await drag(page, [300, 240], [340, 285]);
  const moved = await at(page, 280, 180);
  expect(moved.x).toBeGreaterThan(anchor.x + 20);
  await page.click('#fit');
  const after = await state(page);
  expect(after.view).toEqual(before.view);
  expect(after.calibration).toEqual(before.calibration);
  await expect(page.locator('#undo')).toBeDisabled();
});

test('space drag on canvas pans without starting a polygon', async ({ page }) => {
  await open(page);
  await loadImage(page);
  await page.click('[data-mode=zones]');
  const before = await state(page);
  await page.keyboard.down('Space');
  await drag(page, [300, 240], [340, 285]);
  await page.keyboard.up('Space');
  expect((await state(page)).view.offsetX).toBeGreaterThan(before.view.offsetX + 20);
  expect(await page.evaluate(() => CamioEditor.app.state.draft)).toBeNull();
});

test('editing a vertex at zoom updates its seeded node and is one undo step', async ({ page }) => {
  await demo(page);
  await page.click('[data-mode=edit]');
  const p = await at(page, 210, 170);
  await page.mouse.click(p.x, p.y);
  await page.click('#zoom-in');
  const before = await state(page);
  await drag(page, [420, 266], [380, 240]);
  const after = await state(page);
  expect(Math.abs(after.zones[0].polygon[2][0] - 380)).toBeLessThan(1);
  expect(after.graph.nodes[0].xy).not.toEqual(before.graph.nodes[0].xy);
  expect(after.graph.edges).toEqual(before.graph.edges);
  await page.keyboard.press('Control+z');
  expect((await state(page)).zones).toEqual(before.zones);
  expect((await state(page)).graph).toEqual(before.graph);
  await page.keyboard.press('Control+Shift+z');
  expect((await state(page)).zones).toEqual(after.zones);
});

test('escape, invalid edits and opacity do not modify the project', async ({ page }) => {
  await demo(page);
  await page.click('[data-mode=edit]');
  const p = await at(page, 200, 160);
  await page.mouse.click(p.x, p.y);
  const before = await state(page);
  await page.mouse.down();
  await page.mouse.move(p.x + 60, p.y + 40);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  page.once('dialog', d => d.accept());
  await drag(page, [420, 266], [20, 140]);
  await page.locator('#opacity').fill('5');
  expect((await state(page)).zones).toEqual(before.zones);
  await expect(page.locator('#undo')).toBeDisabled();
});

test('moving and duplicating a zone stays in bounds and a new edit drops redo', async ({ page }) => {
  await demo(page);
  await page.click('[data-mode=edit]');
  await drag(page, [180, 180], [70, 40]);
  const moved = await state(page);
  expect(moved.zones[0].polygon[0]).toEqual([0, 0]);
  await page.click('#duplicate');
  const copy = (await state(page)).zones[4];
  expect(copy.id).not.toBe(moved.zones[0].id);
  expect(copy.color).not.toEqual(moved.zones[0].color);
  await page.click('#undo');
  expect((await state(page)).zones).toEqual(moved.zones);
  await page.locator('#zone-list input').first().fill('Інша назва');
  await expect(page.locator('#redo')).toBeDisabled();
});

test('history restores a deleted zone together with its routes', async ({ page }) => {
  await demo(page);
  const before = await state(page);
  page.once('dialog', d => d.accept());
  await page.locator('#zone-list button').first().click();
  await page.click('#undo');
  expect((await state(page)).graph).toEqual(before.graph);
  expect((await state(page)).zones).toEqual(before.zones);
  await page.keyboard.press('Control+y');
  expect((await state(page)).zones).toHaveLength(3);
});

test('draft survives reload with image, calibration, graph and text, and can be removed', async ({ page }) => {
  await demo(page);
  const name = page.locator('#zone-list input').first();
  await name.selectText();
  await page.keyboard.type('Зала');
  await page.click('#undo');
  await expect(name).toHaveValue('Рецепція');
  await page.click('#redo');
  const before = await state(page);
  await expect(page.locator('#save-status')).toContainText('збережено локально');
  await page.reload();
  await page.locator('#drafts button').first().click();
  await expect(name).toHaveValue('Зала');
  const after = await state(page);
  expect(after.graph).toEqual(before.graph);
  expect(after.calibration).toEqual(before.calibration);
  expect(await page.evaluate(() => CamioEditor.app.state.image.naturalWidth)).toBe(960);
  await expect(page.locator('#undo')).toBeDisabled();
  await page.reload();
  page.once('dialog', d => d.accept());
  await page.getByRole('button', { name: /Видалити чернетку/ }).click();
  await expect(page.locator('#drafts button')).toHaveCount(0);
});

test('storage denial still permits authoring and manual save', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, 'indexedDB', {
    get() { throw new Error('storage disabled'); },
  }));
  await open(page);
  await loadImage(page);
  await drawPolygon(page, [[20, 20], [80, 20], [80, 80]]);
  await expect(page.locator('#save-status')).toContainText('недоступне');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#save-project')]);
  expect(download.suggestedFilename()).toBe('test-map.camio-project.json');
});

test('zoomed out margins cannot create zones outside the image', async ({ page }) => {
  await demo(page);
  await page.click('[data-mode=zones]');
  await page.click('#zoom-out');
  const margin = await at(page, -15, 100);
  await page.mouse.click(margin.x, margin.y);
  expect(await page.evaluate(() => CamioEditor.app.state.draft)).toBeNull();
  await page.keyboard.down('Shift');
  await drag(page, [80, 50], [-15, 100]);
  await page.keyboard.up('Shift');
  const polygon = (await state(page)).zones.at(-1).polygon;
  expect(Math.min(...polygon.map(([x]) => x))).toBe(0);
});
