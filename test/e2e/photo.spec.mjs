import { test, expect } from '@playwright/test';
import { open, drawPolygon, state } from './helpers.mjs';

async function photo(page, input = '#photo-file') {
  const errors = await open(page);
  await page.click('#photo-start');
  const data = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 240;
    canvas.height = 160;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, 240, 160);
    ctx.fillStyle = 'red';
    ctx.fillRect(0, 0, 30, 30);
    return canvas.toDataURL().split(',')[1];
  });
  await page.setInputFiles(input, { name: 'Фото.png', mimeType: 'image/png', buffer: Buffer.from(data, 'base64') });
  await expect(page.locator('#photo-stage')).toBeVisible();
  return errors;
}

test('photo rotation and editor lighting survive save without changing the template', async ({ page }) => {
  const errors = await photo(page);
  await page.click('#photo-turn');
  await page.click('#photo-next');
  await page.locator('#brightness').press('End');
  await page.click('#photo-next');
  await expect(page.locator('#title')).toHaveText('Фото');
  await drawPolygon(page, [[20,20],[100,20],[100,120],[20,120]]);
  expect((await state(page)).zones).toHaveLength(1);
  await page.click('[data-mode="labels"]');
  await page.locator('#zone-list input').first().fill('Вхід');
  expect(await page.evaluate(async () => {
    const file = await CamioEditor.webExport.build(CamioEditor.app.state);
    const archive = await CamioEditor.zip.open(file);
    const bytes = await archive.read('template.png', 1024 * 1024);
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.drawImage(bitmap, 0, 0);
    return ctx.getImageData(50, 50, 1, 1).data[0];
  })).toBe(128);
  const download = page.waitForEvent('download');
  await page.click('#save-project');
  const path = await (await download).path();
  await page.reload();
  await page.setInputFiles('#open-project', path);
  await expect(page.locator('#title')).toHaveText('Фото');
  expect(await page.evaluate(async () => {
    const { guide, project } = CamioEditor.app.state;
    const template = await createImageBitmap(CamioEditor.exporter.templateFile(project).blob);
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    ctx.drawImage(template, 0, 0);
    return [template.width, template.height, ...ctx.getImageData(150, 5, 1, 1).data,
      ctx.getImageData(50, 50, 1, 1).data[0], guide.getContext('2d').getImageData(50, 50, 1, 1).data[0]];
  })).toEqual([160,240,255,0,0,255,128,192]);
  expect(errors).toEqual([]);
});

test('mobile camera picker, keyboard crop, invalid corner, reset and back', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 720 });
  const errors = await photo(page, '#photo-camera');
  await expect(page.locator('#photo-camera')).toHaveAttribute('capture', 'environment');
  const corners = page.locator('#photo-handles button');
  for (const n of [0,3]) await corners.nth(n).press('Shift+ArrowRight');
  await page.click('#photo-next');
  await expect(page.locator('#photo-status')).toContainText('230 × 160');
  await page.click('#photo-back');
  await corners.first().dragTo(corners.nth(2));
  await expect(page.locator('#photo-next')).toBeDisabled();
  await page.click('#photo-reset');
  await page.click('#photo-next');
  await expect(page.locator('#photo-status')).toContainText('240 × 160');
  expect(await page.locator('#photo').evaluate(d => d.clientWidth >= d.scrollWidth)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.locator('#drop')).toBeVisible();
  expect(errors).toEqual([]);
});

test('broken input leaves the editor ready to retry', async ({ page }) => {
  const errors = await open(page);
  await page.click('#photo-start');
  await page.setInputFiles('#photo-file', { name: 'bad.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('bad') });
  await expect(page.locator('#photo-status')).toContainText('Не вдалося');
  await expect(page.locator('#photo-pick')).toBeVisible();
  expect(errors).toEqual([]);
});
