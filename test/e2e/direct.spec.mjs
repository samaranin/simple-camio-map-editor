import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { open, loadImage } from './helpers.mjs';

const KEY = 'sk-SECRET-123456';
const OPENAI = 'https://api.openai.com/**', GEMINI = 'https://generativelanguage.googleapis.com/**';
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };

/** Answer API calls locally. Nothing in this file reaches a provider. */
async function api(page, url, handler) {
  const calls = [];
  await page.route(url, async route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    calls.push(request);
    const [status, body] = await handler(request, calls.length);
    await route.fulfill({ status, headers: cors, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => {});
  });
  return calls;
}
async function start(page) {
  await page.click('[data-mode=ai]');
  await page.click('#ai-direct summary');
  return JSON.parse((await page.inputValue('#ai-prompt')).split('\n').at(-1)).imageId;
}
const suggestions = [{ label: 'Кімната', description: '', seed: [0.5,0.5],
  contour: [[0.4,0.4],[0.6,0.4],[0.6,0.6],[0.4,0.6]], line: null, width: null }];
const openai = text => ({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text }] }] });

test('OpenAI request needs a click, sends only the image and prompt, and enters the same review', async ({ page }) => {
  const errors = await open(page);
  await page.click('#demo');
  const imageId = await start(page);
  const calls = await api(page, OPENAI, () => [200, openai(JSON.stringify({ version: 2, imageId, suggestions }))]);
  await expect(page.locator('#ai-consent')).toContainText('api.openai.com');
  await page.fill('#ai-key', KEY);
  expect(calls).toHaveLength(0);
  await page.click('#ai-send');
  await expect(page.locator('#ai-label')).toHaveValue('Кімната');
  await expect(page.locator('#ai-list')).toBeFocused();
  expect(calls).toHaveLength(1);
  expect(await calls[0].headerValue('authorization')).toBe('Bearer ' + KEY);
  const body = calls[0].postData();
  expect(body).toContain(imageId);
  expect(body).toContain('data:image/png;base64,');
  expect(body).not.toMatch(/Рецепція|Паспортні|SECRET/);
  expect(await page.evaluate(() => CamioEditor.app.state.project.zones.length)).toBe(4);

  // The key stays out of every saved or stored copy.
  await page.click('#ai-accept');
  const files = [];
  for (const selector of ['#ai-save', '#save-project']) {
    const [file] = await Promise.all([page.waitForEvent('download'), page.click(selector)]);
    files.push(await readFile(await file.path(), 'utf8'));
  }
  await expect(page.locator('#save-status')).toContainText('збережено');
  files.push(await page.evaluate(async () => {
    const db = await new Promise(resolve => {
      const request = indexedDB.open('camio-editor-drafts', 1);
      request.onsuccess = () => resolve(request.result);
    });
    const all = name => new Promise(resolve => {
      const request = db.transaction(name).objectStore(name).getAll();
      request.onsuccess = () => resolve(request.result);
    });
    return JSON.stringify([await all('projects'), await all('images'), { ...localStorage }, { ...sessionStorage },
      CamioEditor.app.state.ai, location.href, document.cookie]);
  }));
  for (const text of files) expect(text).not.toContain('SECRET');

  await page.click('#ai-request');
  await expect(page.locator('#ai-key')).toHaveValue(KEY);
  await page.click('#ai-forget');
  await expect(page.locator('#ai-key')).toHaveValue('');
  await page.click('#ai-send');
  await expect(page.locator('#ai-progress')).toContainText('Введіть API-ключ');
  expect(calls).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('Gemini keeps its own key and model, and a broken reply stays editable', async ({ page }) => {
  await open(page);
  await loadImage(page);
  await start(page);
  await page.fill('#ai-key', KEY);
  await page.selectOption('#ai-provider', 'gemini');
  await expect(page.locator('#ai-key')).toHaveValue('');
  await expect(page.locator('#ai-consent')).toContainText('від 18 років');
  const calls = await api(page, GEMINI, () => [200, { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"version":2' }] } }] }]);
  await page.fill('#ai-key', 'gemini-key-1');
  await page.fill('#ai-model', 'custom-model');
  await page.click('#ai-send');
  await expect(page.locator('#ai-status')).toContainText('коректний JSON');
  await expect(page.locator('#ai-raw')).toHaveValue('{"version":2');
  expect(calls[0].url()).toContain('/models/custom-model:generateContent');
  expect(calls[0].url()).not.toContain('gemini-key-1');
  expect(await calls[0].headerValue('x-goog-api-key')).toBe('gemini-key-1');
});

test('errors, a lost network and cancellation leave the editor ready and never retry', async ({ page }) => {
  await open(page);
  await loadImage(page);
  await start(page);
  let release;
  const calls = await api(page, OPENAI, async (request, n) => {
    if (n === 1) return [401, { error: { code: 'invalid_api_key', message: 'Incorrect API key provided: ' + KEY } }];
    await new Promise(resolve => { release = resolve; });
    return [200, openai('{}')];
  });
  await page.fill('#ai-key', KEY);
  await page.click('#ai-send');
  await expect(page.locator('#ai-progress')).toContainText('не прийняв ключ');
  expect(await page.locator('#ai').innerText()).not.toContain('SECRET');

  await page.click('#ai-send');
  await expect(page.locator('#ai-send')).toBeDisabled();
  await expect.poll(() => calls.length).toBe(2);
  await page.click('#ai-cancel');
  await expect(page.locator('#ai-progress')).toContainText('скасовано');
  await expect(page.locator('#ai-send')).toBeEnabled();
  release();

  await page.unroute(OPENAI);
  await page.route(OPENAI, route => route.abort());
  await page.click('#ai-send');
  await expect(page.locator('#ai-progress')).toContainText('Немає зв’язку');
  expect(calls).toHaveLength(2);
  await page.click('#ai-response');
  await expect(page.locator('#ai-import')).toBeEnabled();
});

test('a late reply never reaches another map', async ({ page }) => {
  await open(page);
  await page.click('#demo');
  const imageId = await start(page);
  let release;
  const calls = await api(page, OPENAI, async () => {
    await new Promise(resolve => { release = resolve; });
    return [200, openai(JSON.stringify({ version: 2, imageId, suggestions }))];
  });
  await page.fill('#ai-key', KEY);
  await page.click('#ai-send');
  await expect.poll(() => calls.length).toBe(1);
  page.once('dialog', d => d.accept());
  await loadImage(page);
  await expect(page.locator('#title')).toHaveText('test-map');
  release();
  await page.click('[data-mode=ai]');
  await expect(page.locator('#ai-send')).toBeEnabled();
  await expect(page.locator('#ai-progress')).toHaveText('');
  await page.click('#ai-response');
  await expect(page.locator('#ai-preview')).toBeHidden();
  expect(await page.evaluate(() => CamioEditor.app.state.ai.data)).toBeFalsy();
});

test('a Claude request passes the page policy and enters the same review', async ({ page }) => {
  const errors = await open(page);
  await page.click('#demo');
  const imageId = await start(page);
  await page.selectOption('#ai-provider', 'claude');
  await expect(page.locator('#ai-consent')).toContainText('api.anthropic.com');
  await expect(page.locator('#ai-consent')).toContainText('не навчає');
  await expect(page.locator('#ai-model')).toHaveValue('claude-opus-5-5');
  const text = JSON.stringify({ version: 2, imageId, suggestions });
  const calls = await api(page, 'https://api.anthropic.com/**', () => [200,
    { type: 'message', stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text }] }]);
  await page.fill('#ai-key', KEY);
  await page.click('#ai-send');
  await expect(page.locator('#ai-label')).toHaveValue('Кімната');
  expect(calls).toHaveLength(1);
  expect(await calls[0].headerValue('x-api-key')).toBe(KEY);
  expect(await calls[0].headerValue('anthropic-dangerous-direct-browser-access')).toBe('true');
  const body = calls[0].postData();
  expect(body).toContain(imageId);
  expect(body).not.toMatch(/Рецепція|Паспортні|SECRET/);
  expect(JSON.parse(body).messages[0].content[0].source.media_type).toBe('image/png');
  expect(errors).toEqual([]);
});

test('page scripts cannot send requests to any other address', async ({ page }) => {
  await open(page);
  let reached = false;
  await page.route('https://example.com/**', route => { reached = true; return route.fulfill({ headers: cors, body: 'x' }); });
  expect(await page.evaluate(() => fetch('https://example.com/').then(() => 'ok', () => 'blocked'))).toBe('blocked');
  expect(reached).toBe(false);
});

test('a direct text request names the sent zone data and holds no route, scale or recording', async ({ page }) => {
  const errors = await open(page);
  await page.click('#demo');
  await page.click('[data-mode=ai]');
  await page.selectOption('#ai-task', 'texts');
  await page.selectOption('#ai-scope', 'all');
  await page.click('#ai-direct summary');
  const imageId = JSON.parse((await page.inputValue('#ai-prompt')).split('\n').at(-1)).imageId;
  const reply = { version: 1, kind: 'descriptions', imageId, overview: 'Огляд.', zones: [] };
  const calls = await api(page, OPENAI, () => [200, openai(JSON.stringify(reply))]);
  await expect(page.locator('#ai-consent')).toContainText('ID, назви, детальні описи й положення зон: 4');
  await page.fill('#ai-key', KEY);
  await page.click('#ai-send');
  await expect(page.locator('#ai-texts option')).toHaveCount(1);
  const body = JSON.parse(calls[0].postData());
  expect(body.text.format.name).toBe('map_texts');
  expect(body.text.format.schema.required).toContain('kind');
  const sent = JSON.stringify(body);
  expect(sent).toContain('Паспортні послуги');
  expect(sent).not.toMatch(/waypoint|pixelsPerCm|data:audio|"edges"/);
  expect(errors).toEqual([]);
});

test('an area request sends only the crop, and changing the area meanwhile does not move its reply', async ({ page }) => {
  const errors = await open(page);
  await loadImage(page);
  const imageId = await start(page);
  for (let i = 0; i < 3; i++) await page.click('#zoom-in');
  await page.click('#ai-area');
  const area = await page.evaluate(() => CamioEditor.app.state.ai.area);
  const [x0, y0, x1, y1] = area, w = x1 - x0, h = y1 - y0;
  await expect(page.locator('#ai-consent')).toContainText('лише вибраної області');
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const reply = { version: 2, imageId: imageId + '@' + area.join(','), suggestions };
  const calls = await api(page, OPENAI, async () => { await gate; return [200, openai(JSON.stringify(reply))]; });
  await page.fill('#ai-key', KEY);
  await page.click('#ai-send');
  await expect.poll(() => calls.length).toBe(1);
  await page.click('#ai-whole');
  await expect(page.locator('#ai-consent')).not.toContainText('області');
  release();
  await expect(page.locator('#ai-label')).toHaveValue('Кімната');
  const body = JSON.parse(calls[0].postData());
  expect(body.input[0].content[0].text).toContain(reply.imageId);
  expect(await page.evaluate(async src => {
    const img = new Image();
    img.src = src;
    await img.decode();
    return [img.width, img.height];
  }, body.input[0].content[1].image_url)).toEqual([w * 2, h * 2]);
  expect(await page.evaluate(() => CamioEditor.app.state.ai.data.suggestions[0].seed))
    .toEqual([(x0 + w / 2) / 800, (y0 + h / 2) / 600]);
  expect(errors).toEqual([]);
});
