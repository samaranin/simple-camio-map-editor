import { test, expect } from '@playwright/test';
import { open, loadImage, at, drawPolygon, state } from './helpers.mjs';

test('the page opens from a file:// URL with no console errors', async ({ page }) => {
  const errors = await open(page);
  await expect(page.locator('#drop')).toBeVisible();
  expect(errors).toEqual([]);
});

test('a loaded image fills and centres the stage', async ({ page }) => {
  // Regression: the canvas is a replaced element, so inset:0 alone left it at its
  // intrinsic 300x150 in the corner and the map rendered tiny in the top-left.
  const errors = await open(page);
  await loadImage(page, 800, 600);

  const m = await page.evaluate(() => {
    const c = document.getElementById('canvas');
    const s = document.getElementById('stage');
    return {
      canvasCss: [c.clientWidth, c.clientHeight],
      stage: [s.clientWidth, s.clientHeight],
      bitmap: [c.width, c.height],
      view: CamioEditor.app.state.view,
    };
  });

  expect(m.canvasCss).toEqual(m.stage);            // the canvas fills the stage
  expect(m.bitmap).toEqual(m.stage);               // and its bitmap matches its box
  expect(m.view.scale).toBeGreaterThan(0.9);       // 800x600 into 960x800 scales up
  expect(m.view.offsetX).toBeGreaterThan(0);       // centred, not parked at 0,0
  expect(m.view.offsetY).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('drawing a polygon creates one zone with an allocated colour', async ({ page }) => {
  await open(page);
  await loadImage(page);
  await drawPolygon(page, [[100, 100], [300, 100], [300, 300], [100, 300]]);

  const s = await state(page);
  expect(s.zones).toHaveLength(1);
  expect(s.zones[0].id).toBe('zone-1');
  expect(s.zones[0].color).not.toEqual([255, 255, 255]);
  expect(s.zones[0].polygon).toHaveLength(4);
});

test('two zones get different colours', async ({ page }) => {
  await open(page);
  await loadImage(page);
  await drawPolygon(page, [[50, 50], [200, 50], [200, 200], [50, 200]]);
  await drawPolygon(page, [[400, 300], [600, 300], [600, 500], [400, 500]]);

  const s = await state(page);
  expect(s.zones).toHaveLength(2);
  expect(s.zones[0].color).not.toEqual(s.zones[1].color);
});

test('Escape abandons a draft without creating a zone', async ({ page }) => {
  await open(page);
  await loadImage(page);
  for (const [ix, iy] of [[100, 100], [200, 100], [200, 200]]) {
    const p = await at(page, ix, iy);
    await page.mouse.click(p.x, p.y);
  }
  await page.keyboard.press('Escape');

  expect((await state(page)).zones).toHaveLength(0);
});

test('typing a label keeps keyboard focus in the field', async ({ page }) => {
  // A full panel re-render would rebuild the list and steal focus per keystroke.
  await open(page);
  await loadImage(page);
  await drawPolygon(page, [[100, 100], [300, 100], [300, 300], [100, 300]]);

  const input = page.locator('#zone-list input').first();
  await input.click();
  await page.keyboard.type('Паспортні послуги');

  expect(await input.inputValue()).toBe('Паспортні послуги');
  expect(await input.evaluate((el) => el === document.activeElement)).toBe(true);
  expect((await state(page)).zones[0].label).toBe('Паспортні послуги');
});

test('a deleted zone takes its graph node and edges with it', async ({ page }) => {
  await open(page);
  await loadImage(page);
  await drawPolygon(page, [[50, 50], [200, 50], [200, 200], [50, 200]]);
  await drawPolygon(page, [[400, 300], [600, 300], [600, 500], [400, 500]]);

  await page.click('#toolbar button[data-mode="graph"]');
  await page.click('#seed');
  const seeded = await state(page);
  expect(seeded.graph.nodes).toHaveLength(2);

  // connect them so there is an edge to lose
  const n1 = await at(page, ...seeded.graph.nodes[0].xy);
  const n2 = await at(page, ...seeded.graph.nodes[1].xy);
  await page.mouse.click(n1.x, n1.y);
  await page.mouse.click(n2.x, n2.y);
  expect((await state(page)).graph.edges).toHaveLength(1);

  await page.click('#toolbar button[data-mode="zones"]');
  await page.locator('#zone-list button').first().click();

  const after = await state(page);
  expect(after.zones).toHaveLength(1);
  expect(after.graph.nodes).toHaveLength(1);
  expect(after.graph.edges).toHaveLength(0);
});

test('seeding zone nodes twice does not duplicate them', async ({ page }) => {
  await open(page);
  await loadImage(page);
  await drawPolygon(page, [[50, 50], [200, 50], [200, 200], [50, 200]]);

  await page.click('#toolbar button[data-mode="graph"]');
  await page.click('#seed');
  await page.click('#seed');

  expect((await state(page)).graph.nodes).toHaveLength(1);
});

test('o marks the origin and Delete removes a node', async ({ page }) => {
  await open(page);
  await loadImage(page);
  await page.click('#toolbar button[data-mode="graph"]');

  const p = await at(page, 300, 300);
  await page.mouse.click(p.x, p.y);
  await page.keyboard.press('o');
  expect((await state(page)).graph.origin).toBe('waypoint-1');

  await page.mouse.click(p.x, p.y);
  await page.keyboard.press('Delete');
  const s = await state(page);
  expect(s.graph.nodes).toHaveLength(0);
  expect(s.graph.origin).toBeNull();
});

test('a fresh page can open a saved project without loading an image first', async ({ page }) => {
  // Regression: the open-project control used to live inside the actions block,
  // which render() skips while there is no project - so on a fresh page there was
  // no way to reopen saved work at all. It is static markup outside #panel now.
  const errors = await open(page);

  await expect(page.locator('#open-project')).toBeVisible();
  await expect(page.locator('#panel')).toContainText('відкрий збережений проєкт');
  expect(errors).toEqual([]);
});

test('the open control survives a panel re-render', async ({ page }) => {
  await open(page);
  await loadImage(page);
  await drawPolygon(page, [[100, 100], [300, 100], [300, 300], [100, 300]]);
  await page.click('#toolbar button[data-mode="graph"]');
  await page.click('#toolbar button[data-mode="zones"]');

  await expect(page.locator('#open-project')).toBeVisible();
  expect(await page.locator('#open-project').count()).toBe(1);
});
