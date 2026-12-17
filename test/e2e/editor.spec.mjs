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
  page.once('dialog', dialog => dialog.accept());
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
  await expect(page.getByText('Відкрити проєкт', { exact: true })).toBeVisible();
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

test('the demo opens ready for edits and clicking a zone selects its label', async ({ page }) => {
  const errors = await open(page);
  await page.click('#demo');
  await expect(page.locator('#findings')).toContainText('Готово до експорту');
  const p = await at(page, 200, 180);
  await page.mouse.click(p.x, p.y);
  await expect(page.locator('#zone-list input').first()).toBeFocused();
  await page.keyboard.type('Нова назва');
  expect((await state(page)).zones[0].label).toBe('Нова назва');
  page.once('dialog', d => d.dismiss());
  await page.locator('#zone-list button').first().click();
  expect((await state(page)).zones).toHaveLength(4);
  expect(errors).toEqual([]);
});

test('labels mode targets the topmost zone and does not create a new one', async ({ page }) => {
  await open(page);
  await loadImage(page);
  await drawPolygon(page, [[30, 30], [400, 30], [400, 400], [30, 400]]);
  await drawPolygon(page, [[80, 80], [240, 80], [240, 240], [80, 240]]);
  await page.click('[data-mode=labels]');
  const p = await at(page, 130, 130);
  await page.mouse.click(p.x, p.y);
  await page.keyboard.type('Каса');
  expect((await state(page)).zones.map(z => z.label)).toEqual(['', 'Каса']);
});

test('route actions work without shortcuts and typing cannot delete a node', async ({ page }) => {
  await open(page);
  await loadImage(page);
  await drawPolygon(page, [[50, 50], [200, 50], [200, 200]]);
  await page.click('[data-mode=graph]');
  const p = await at(page, 350, 250);
  await page.mouse.click(p.x, p.y);
  await page.locator('#zone-list input').focus();
  await page.keyboard.press('o');
  await page.keyboard.press('Delete');
  expect((await state(page)).graph.origin).toBeNull();
  await page.click('#set-origin');
  expect((await state(page)).graph.origin).toBe('waypoint-1');
  await page.click('#remove-node');
  expect((await state(page)).graph.nodes).toHaveLength(0);
});

test('a long zone list scrolls independently of the map and project actions', async ({ page }) => {
  await open(page);
  await loadImage(page);
  for (let i = 0; i < 20; i++) {
    const x = 20 + i * 36;
    await drawPolygon(page, [[x, 20], [x + 25, 20], [x, 60]]);
  }
  for (const width of [1366, 390]) {
    await page.setViewportSize({ width, height: 768 });
    await page.locator('#zone-list input').last().focus();
    await expect(page.locator('#save-project')).toBeInViewport();
    await expect(page.locator('#export-all')).toBeInViewport();
    expect((await page.locator('#canvas').boundingBox()).width).toBeGreaterThan(width * 0.7);
    expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(width);
  }
});

test('a cancelled or unreadable replacement preserves the current project', async ({ page }) => {
  const errors = await open(page);
  await page.click('#demo');
  await page.waitForSelector('#zone-list input');
  const before = await state(page);
  const invalid = { name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{') };
  const dialogs = [];
  page.on('dialog', async d => {
    dialogs.push(d.type());
    if (dialogs.length === 1) await d.dismiss();
    else await d.accept();
  });
  await page.setInputFiles('#open-project', invalid);
  await page.setInputFiles('#open-project', invalid);
  await expect.poll(() => dialogs).toEqual(['confirm', 'confirm', 'alert']);
  expect(await state(page)).toEqual(before);
  expect(errors).toEqual([]);
});

test('touch can select and rename a zone on a narrow screen', async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
  try {
    await open(page);
    await page.tap('#demo');
    await page.waitForSelector('#zone-list input');
    const p = await at(page, 600, 400);
    await page.touchscreen.tap(p.x, p.y);
    await expect(page.locator('#zone-list input').last()).toBeFocused();
    await page.keyboard.type('Видача документів');
    expect((await state(page)).zones[3].label).toBe('Видача документів');
  } finally {
    await page.close();
  }
});
