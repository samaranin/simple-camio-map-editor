import { test, expect } from '@playwright/test';
import { open, loadImage, at, state, drawPolygon } from './helpers.mjs';

async function clickPixel(page, x, y) {
  const p = await at(page, x, y);
  await page.mouse.click(p.x, p.y);
}

test('region preview can be adjusted, cancelled or committed in one undo step', async ({ page }) => {
  const errors = await open(page);
  await loadImage(page);
  await page.click('[data-mode=region]');
  await clickPixel(page, 15, 12);
  await expect(page.locator('#region-add')).toBeEnabled();
  expect((await state(page)).zones).toHaveLength(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('#region-add')).toBeDisabled();
  await clickPixel(page, 15, 12);
  await page.click('#region-add');
  await expect(page.locator('#zone-list input')).toBeFocused();
  const zone = (await state(page)).zones[0];
  expect(zone.polygon).toHaveLength(4);
  expect(zone.polygon).toContainEqual([40,30]);
  await page.click('#undo');
  expect((await state(page)).zones).toHaveLength(0);
  await page.click('#redo');
  expect((await state(page)).zones).toEqual([zone]);
  await clickPixel(page, 15, 12);
  await expect(page.locator('#region-add')).toBeDisabled();
  await clickPixel(page, 200, 120);
  await expect(page.locator('#region-status')).toContainText('фон');
  await page.click('#region-cancel');
  expect((await state(page)).zones).toEqual([zone]);
  expect(errors).toEqual([]);
});

test('tolerance changes the preview and Web export preserves the existing zone in the hole', async ({ page }) => {
  const errors = await open(page);
  const png = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 320;
    c.height = 180;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#505050'; ctx.fillRect(0, 0, 160, 180);
    ctx.fillStyle = '#696969'; ctx.fillRect(160, 0, 160, 180);
    return c.toDataURL().split(',')[1];
  });
  await page.setInputFiles('#file', { name: 'two.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await page.waitForSelector('#toolbar');
  await drawPolygon(page, [[30,30],[70,30],[70,70],[30,70]]);
  await page.locator('#zone-list input').fill('Стіл');
  await page.click('[data-mode=region]');
  await clickPixel(page, 10, 10);
  await expect(page.locator('#region-status')).not.toContainText('фон');
  await page.locator('#region-settings input[type=range]').press('ArrowRight');
  await expect(page.locator('#region-status')).toContainText('фон');
  await page.click('#region-add');
  await page.locator('#zone-list input').last().fill('Зала');
  const zones = (await state(page)).zones;
  expect(zones[1].rings).toHaveLength(1);
  expect(await page.evaluate(async () => {
    const ce = CamioEditor;
    const file = await ce.webExport.build(ce.app.state);
    const copy = await ce.webImport.read(file);
    return [[50,50],[10,10],[250,100]].map(p => copy.zones.filter(z => ce.geometry.pointInZone(p,z)).map(z => z.label));
  })).toEqual([['Стіл'], ['Зала'], ['Зала']]);
  expect(errors).toEqual([]);
});

test('touch preview clears on mode switch and works on a zoomed map', async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
  try {
    const errors = await open(page);
    await loadImage(page, 320, 180);
    await page.tap('[data-mode=region]');
    await page.tap('#zoom-in');
    const p = await at(page, 150, 90);
    await page.touchscreen.tap(p.x, p.y);
    await expect(page.locator('#region-add')).toBeEnabled();
    await page.tap('[data-mode=zones]');
    await page.tap('[data-mode=region]');
    await expect(page.locator('#region-add')).toBeDisabled();
    expect((await state(page)).zones).toHaveLength(0);
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});
