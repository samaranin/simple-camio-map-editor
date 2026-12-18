import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { crc32, deflateRawSync } from 'node:zlib';
import { open, at } from './helpers.mjs';

// Small generated fixtures exercise both ZIP storage methods without a server.
function zip(entries, method = 8) {
  const local = [], central = [];
  let offset = 0;
  for (const [name, bytes] of entries) {
    const payload = method ? deflateRawSync(bytes) : bytes;
    const filename = Buffer.from(name);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0x800, 6);
    header.writeUInt16LE(method, 8);
    header.writeUInt32LE(crc32(bytes), 14);
    header.writeUInt32LE(payload.length, 18);
    header.writeUInt32LE(bytes.length, 22);
    header.writeUInt16LE(filename.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50);
    header.copy(entry, 6, 4);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, filename);
    local.push(header, filename, payload);
    offset += header.length + filename.length + payload.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(Buffer.concat(central).length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, ...central, end]);
}

function clip() {
  const wav = Buffer.alloc(44 + 1600);
  wav.write('RIFF');
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(1600, 40);
  return wav;
}

async function files(page) {
  const [template, mask] = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 160;
    c.height = 90;
    const ctx = c.getContext('2d');
    const blank = c.toDataURL();
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, 160, 90);
    ctx.fillStyle = '#123456';
    ctx.fillRect(10, 10, 80, 60);
    ctx.fillRect(95, 10, 5, 5);
    ctx.fillStyle = 'white';
    ctx.fillRect(20, 20, 30, 30);
    ctx.fillStyle = '#ed5481';
    ctx.fillRect(110, 15, 30, 40);
    return [blank, c.toDataURL()];
  });
  const metadata = { title: 'Поверх' };
  const hotspots = [
    { title: 'Зала', description: 'Вхід', color: [18, 52, 86], sound: 'sounds/звук.wav' },
    { title: 'Зала', color: [237, 84, 129], sound: 'sounds/звук.wav' },
  ];
  return [
    ['data.json', Buffer.from(JSON.stringify({ metadata, hotspots }))],
    ['template.png', Buffer.from(template.split(',')[1], 'base64')],
    ['colorMap.png', Buffer.from(mask.split(',')[1], 'base64')],
    ['sounds/звук.wav', clip()],
  ];
}

const upload = (name, buffer) => ({ name, mimeType: 'application/zip', buffer });
test.afterEach(async ({ page }) => expect(await page.pageErrors()).toEqual([]));

test('standalone Web CamIO restores editable regions, holes and separate islands', async ({ page }) => {
  await open(page);
  await page.setInputFiles('#import-map', upload('School.CAMIO', zip(await files(page))));
  await expect(page.locator('#zone-list input')).toHaveCount(2);
  await expect(page.locator('[data-mode=edit]')).toHaveAttribute('aria-pressed', 'true');
  const click = async (x, y) => {
    const pt = await at(page, x, y);
    await page.mouse.click(pt.x, pt.y);
  };
  await click(30, 30);
  await expect(page.locator('#duplicate')).toBeDisabled();
  await click(97, 12);
  await expect(page.locator('#duplicate')).toBeEnabled();
  const a = await at(page, 15, 35), b = await at(page, 20, 35);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y);
  await page.mouse.up();
  const bounds = () => page.evaluate(() => CamioEditor.app.state.project.zones[0].rings
    .map(r => CamioEditor.geometry.bounds(r).minX));
  const moved = await bounds();
  expect(moved[0]).toBeCloseTo(25, 0);
  expect(moved[1]).toBeCloseTo(100, 0);
  await page.click('#undo');
  expect(await bounds()).toEqual([20, 95]);
});

test('SIM import keeps recordings and descriptions through project and draft recovery', async ({ page }) => {
  await open(page);
  const inner = zip(await files(page), 0);
  const outer = zip([['map.svg', Buffer.from('<svg/>')], ['camio_assets.camio', inner]]);
  await page.setInputFiles('#open-project', upload('school_bundle.zip', outer));
  await page.click('[data-mode=labels]');
  await page.locator('summary').first().click();
  const description = page.locator('#zone-list textarea').first();
  await expect(description).toHaveValue('Вхід');
  await description.fill('Новий опис');
  await page.locator('#zone-list input').first().fill('Перший зал');
  await expect(page.locator('#save-status')).toContainText('збережено');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#save-project')]);
  const buffer = await readFile(await download.path());
  const saved = JSON.parse(buffer);
  expect(saved.schemaVersion).toBe(2);
  expect(saved.audio.recordings).toHaveLength(1);
  expect(saved.audio.recordings[0].url).toBe('data:audio/wav;base64,' + clip().toString('base64'));
  for (const draft of [true, false]) {
    await page.reload();
    if (draft) await page.locator('#drafts button').first().click();
    else await page.setInputFiles('#open-project', upload('school.camio-project.json', buffer));
    await page.click('[data-mode=labels]');
    await page.locator('summary').first().click();
    await expect(description).toHaveValue('Новий опис');
    await expect(page.locator('#zone-list input').first()).toHaveValue('Перший зал');
    await expect(page.locator('audio').first()).toHaveAttribute('src', saved.audio.recordings[0].url);
    expect(await page.evaluate(() => CamioEditor.app.state.project.zones)).toEqual(saved.zones);
  }
});

test('invalid archives preserve the open project', async ({ page }) => {
  await open(page);
  const entries = await files(page);
  const corrupt = zip(entries, 0);
  corrupt[40] ^= 1;
  await page.click('#demo');
  await expect(page.locator('#zone-list input')).toHaveCount(4);
  const failures = [];
  page.on('dialog', async d => {
    if (d.type() === 'alert') failures.push(d.message());
    await d.accept();
  });
  const name = await page.locator('#title').textContent();
  const bad = [corrupt, zip(entries.slice(0, 3)), zip([...entries, entries[0]]),
    zip([...entries, ['../escape', clip()]]), zip(entries).subarray(0, 60)];
  for (const [i, buffer] of bad.entries()) {
    await page.setInputFiles('#open-project', upload('bad.camio', buffer));
    await expect.poll(() => failures.length).toBe(i + 1);
    await expect(page.locator('#title')).toHaveText(name);
    await expect(page.locator('#zone-list input')).toHaveCount(4);
  }
});

async function webDownload(page) {
  await page.click('#choose-format');
  await expect(page.locator('.export-warning')).toContainText('маршрути');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#export-web')]);
  expect(download.suggestedFilename()).toMatch(/\.camio$/);
  return readFile(await download.path());
}

async function changeRecording(page, label, bytes) {
  const [picker] = await Promise.all([
    page.waitForEvent('filechooser'), page.getByRole('button', { name: label }).first().click(),
  ]);
  await picker.setFiles({ name: 'кліп.wav', mimeType: 'audio/wav', buffer: bytes });
}

test('Web package round trip preserves shared recordings, titles, holes and edited descriptions', async ({ page }) => {
  await open(page);
  await page.setInputFiles('#import-map', upload('input.camio', zip(await files(page))));
  await page.click('[data-mode=labels]');
  await page.locator('summary').first().click();
  await page.locator('#zone-list textarea').first().fill('Новий вхід');
  await page.locator('#zone-list input').last().fill('Інша зала');
  const exported = await webDownload(page);
  await page.reload();
  await page.setInputFiles('#import-map', upload('output.camio', exported));
  await expect(page.locator('#zone-list input').last()).toHaveValue('Інша зала');
  const p = await page.evaluate(() => CamioEditor.app.state.project);
  expect(p.zones[0].description).toBe('Новий вхід');
  expect(p.zones[0].rings).toHaveLength(2);
  expect(p.zones.map(z => z.color)).toEqual([[18, 52, 86], [237, 84, 129]]);
  expect(p.audio.recordings).toHaveLength(1);
  expect(p.audio.recordings[0].url).toBe('data:audio/wav;base64,' + clip().toString('base64'));
  expect(p.zones.map(z => z.recording)).toEqual([0, 0]);
});

test('recording changes affect only one zone and persist through undo and a draft', async ({ page }) => {
  await open(page);
  await page.setInputFiles('#import-map', upload('input.camio', zip(await files(page))));
  await page.click('[data-mode=labels]');
  await page.locator('summary').first().click();
  const next = clip();
  next[45] = 100;
  const url = 'data:audio/wav;base64,' + next.toString('base64');
  const original = 'data:audio/wav;base64,' + clip().toString('base64');
  await changeRecording(page, 'Замінити запис', next);
  await expect(page.locator('audio').first()).toHaveAttribute('src', url);
  await expect(page.locator('audio').last()).toHaveAttribute('src', original);
  await page.getByRole('button', { name: 'Прибрати запис' }).first().click();
  await expect(page.locator('audio')).toHaveCount(1);
  await page.click('#undo');
  await expect(page.locator('audio').first()).toHaveAttribute('src', url);
  await page.click('#redo');
  await expect(page.locator('audio')).toHaveCount(1);
  await expect(page.locator('#save-status')).toContainText('збережено');
  await page.reload();
  await page.locator('#drafts button').first().click();
  await page.click('[data-mode=labels]');
  await expect(page.locator('audio')).toHaveCount(1);
  await expect(page.locator('audio')).toHaveAttribute('src', original);
  await page.locator('summary').first().click();
  await changeRecording(page, 'Додати запис', next);
  await expect(page.locator('audio').first()).toHaveAttribute('src', url);
  await expect(page.locator('#save-status')).toContainText('збережено');
  await page.reload();
  await page.locator('#drafts button').first().click();
  await page.click('[data-mode=labels]');
  await expect(page.locator('audio').first()).toHaveAttribute('src', url);
});

test('native demo exports Web CamIO with text and audio, rejecting a corrupt replacement', async ({ page }) => {
  await open(page);
  await page.click('#demo');
  await page.locator('summary').first().click();
  await page.locator('#zone-list textarea').first().fill('Пояснення');
  await changeRecording(page, 'Додати запис', clip());
  await expect(page.locator('audio')).toHaveCount(1);
  const messages = [];
  page.on('dialog', async d => { messages.push(d.message()); await d.accept(); });
  await changeRecording(page, 'Замінити запис', clip().subarray(0, 100));
  await expect.poll(() => messages.length).toBe(1);
  const buffer = await webDownload(page);
  await page.reload();
  await page.setInputFiles('#open-project', upload('demo.camio', buffer));
  await expect(page.locator('#zone-list input')).toHaveCount(4);
  await page.click('[data-mode=labels]');
  await expect(page.locator('#zone-list textarea').first()).toHaveValue('Пояснення');
  await expect(page.locator('audio')).toHaveAttribute('src', 'data:audio/wav;base64,' + clip().toString('base64'));
});

test('Web export refuses a hidden zone or blank title before download', async ({ page }) => {
  await open(page);
  await page.click('#demo');
  const downloads = [];
  page.on('download', d => downloads.push(d));
  await page.locator('#zone-list input').first().fill('');
  await page.click('#choose-format');
  await page.click('#export-web');
  await expect(page.locator('#format-status')).toContainText('без підпису');
  await page.keyboard.press('Escape');
  await page.locator('#zone-list input').first().fill('Вхід');
  await page.evaluate(() => {
    const zones = CamioEditor.app.state.project.zones;
    zones[1].polygon = zones[0].polygon;
  });
  await page.click('#choose-format');
  await page.click('#export-web');
  await expect(page.locator('#format-status')).toContainText('відсутній');
  expect(downloads).toEqual([]);
});

test('overview and language come from the package, are edited, undone and exported', async ({ page }) => {
  await open(page);
  const entries = await files(page);
  const data = JSON.parse(entries[0][1]);
  data.metadata = { title: 'Поверх', lang: 'fr-FR', longDescription: 'Опис із пакета',
    shortDescription: 'Коротко', creationDate: '2020-01-02' };
  entries[0][1] = Buffer.from(JSON.stringify(data));
  await page.setInputFiles('#import-map', upload('input.camio', zip(entries)));
  await page.click('[data-mode=labels]');
  await expect(page.locator('#map-text')).toHaveValue('Опис із пакета');
  await expect(page.locator('#map-lang')).toHaveValue('fr-FR');
  await page.locator('#map-text').fill('Новий опис');
  await page.selectOption('#map-lang', 'en-US');
  await page.click('#undo');
  await expect(page.locator('#map-lang')).toHaveValue('fr-FR');
  await expect(page.locator('#map-text')).toHaveValue('Новий опис');
  await page.click('#undo');
  await expect(page.locator('#map-text')).toHaveValue('Опис із пакета');
  // Undo restores the two texts and keeps the recordings.
  expect(await page.evaluate(() => CamioEditor.app.state.project.audio.recordings.length)).toBe(1);
  await page.click('#redo');
  await expect(page.locator('#map-text')).toHaveValue('Новий опис');
  const exported = await webDownload(page);
  await page.reload();
  await page.setInputFiles('#import-map', upload('output.camio', exported));
  await expect(page.locator('#zone-list input')).toHaveCount(2);
  const audio = await page.evaluate(() => CamioEditor.app.state.project.audio);
  expect(audio.mapDescriptionText).toBe('Новий опис');
  expect(audio.lang).toBe('fr-FR');
  expect(audio.web.metadata.shortDescription).toBe('Коротко');
  expect(audio.web.metadata.creationDate).toBe('2020-01-02');
  // An emptied overview is exported empty, not taken back from the package.
  await page.click('[data-mode=labels]');
  await page.locator('#map-text').fill('');
  await page.selectOption('#map-lang', 'en-US');
  const cleared = await webDownload(page);
  await page.reload();
  await page.setInputFiles('#import-map', upload('cleared.camio', cleared));
  await expect(page.locator('#zone-list input')).toHaveCount(2);
  const again = await page.evaluate(() => CamioEditor.app.state.project.audio);
  expect(again.mapDescriptionText).toBe('');
  expect(again.lang).toBe('en-US');
});

test('a cleared overview of a package without a language tag stays cleared', async ({ page }) => {
  await open(page);
  const entries = await files(page);
  const data = JSON.parse(entries[0][1]);
  data.metadata = { title: 'Поверх', longDescription: 'Опис із пакета' };
  entries[0][1] = Buffer.from(JSON.stringify(data));
  await page.setInputFiles('#import-map', upload('input.camio', zip(entries)));
  await page.click('[data-mode=labels]');
  await expect(page.locator('#map-text')).toHaveValue('Опис із пакета');
  await page.locator('#map-text').fill('');
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('#save-project')]);
  const saved = await readFile(await file.path());
  await expect(page.locator('#save-status')).toContainText('збережено');
  await page.reload();
  await page.locator('#drafts button').first().click();
  await page.click('[data-mode=labels]');
  await expect(page.locator('#map-text')).toHaveValue('');
  await page.reload();
  await page.setInputFiles('#open-project', { name: 'saved.json', mimeType: 'application/json', buffer: saved });
  await expect(page.locator('#zone-list input')).toHaveCount(2);
  await page.click('[data-mode=labels]');
  await expect(page.locator('#map-text')).toHaveValue('');
});
