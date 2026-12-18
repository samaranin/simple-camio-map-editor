const { test } = require('node:test');
const assert = require('node:assert/strict');
const ai = require('../src/ai-providers.js');
const exchange = require('../src/ai-exchange.js');
const texts = require('../src/ai-texts.js');

const key = 'sk-SECRET-123456';
const options = { model: 'some-model.1', key, prompt: 'Запит', image: 'data:image/png;base64,AAAA' };
const reply = (status, data) => async () => new Response(JSON.stringify(data), { status });
const openai = (text, extra) => ({ status: 'completed', output: [{ type: 'reasoning' },
  { type: 'message', content: [{ type: 'output_text', text }] }], ...extra });
const gemini = (text, finishReason = 'STOP') => ({ candidates: [{ finishReason,
  content: { parts: [{ text: 'думки', thought: true }, { text }] } }] });
const claude = (text, stop_reason = 'end_turn') => ({ type: 'message', stop_reason,
  content: [{ type: 'thinking', thinking: '' }, { type: 'text', text }] });
const ids = Object.keys(ai.providers);

test('requests go to the provider host over HTTPS with the key only in a header', () => {
  for (const [id, { host }] of Object.entries(ai.providers)) {
    const { url, init } = ai.request(id, options);
    assert.equal(new URL(url).origin, 'https://' + host);
    assert.ok(!url.includes(key) && !init.body.includes(key));
    assert.equal(Object.values(init.headers).filter(v => v.includes(key)).length, 1);
    assert.ok(init.body.includes('Запит') && init.body.includes('AAAA'));
    assert.deepEqual([init.credentials, init.redirect, init.referrerPolicy], ['omit', 'error', 'no-referrer']);
  }
  const body = JSON.parse(ai.request('openai', options).init.body);
  assert.equal(body.store, false);
  assert.equal(body.input[0].content[1].image_url, options.image);
  assert.equal(JSON.parse(ai.request('gemini', options).init.body).contents[0].parts[1].inlineData.data, 'AAAA');
});

test('a Claude request asks for JSON by schema and names its API version and browser use', () => {
  const { url, init } = ai.request('claude', options);
  assert.equal(url, 'https://api.anthropic.com/v1/messages');
  assert.deepEqual(init.headers, { 'Content-Type': 'application/json', 'x-api-key': key,
    'anthropic-version': '2026-10-21', 'anthropic-dangerous-direct-browser-access': 'true' });
  const body = JSON.parse(init.body);
  assert.deepEqual(Object.keys(body).sort(), ['max_tokens', 'messages', 'model', 'output_config']);
  assert.equal(body.output_config.format.type, 'json_schema');
  assert.equal(body.output_config.format.schema.properties.suggestions.type, 'array');
  assert.deepEqual(body.messages[0].content.map(block => block.type), ['image', 'text']);
  assert.deepEqual(body.messages[0].content[0].source, { type: 'base64', media_type: 'image/png', data: 'AAAA' });
  const texts = { name: 'map_texts', schema: { type: 'object' } };
  assert.deepEqual(JSON.parse(ai.request('claude', { ...options, schema: texts }).init.body).output_config.format.schema, texts.schema);
  const big = 'data:image/png;base64,' + 'A'.repeat(11 * 1024 * 1024);
  assert.throws(() => ai.request('claude', { ...options, image: big }), /ручний обмін/);
});

test('bad keys, model names and oversized images stop before the network', async () => {
  const fetch = () => assert.fail('network used');
  for (const bad of [{ key: '' }, { key: 'with space 123' }, { key: 'ключ-ключ' }, { model: '' }, { model: '../x' },
    { image: 'data:image/png;base64,' + 'A'.repeat(20 * 1024 * 1024) }]) {
    for (const id of ids) await assert.rejects(ai.send(id, { ...options, ...bad }, { fetch }));
  }
});

test('replies from every provider reach the v2 parser', async () => {
  const text = JSON.stringify({ version: 2, imageId: 'x', suggestions: [
    { label: 'Зона', description: '', seed: [0.5,0.5], contour: null, line: [[0,0],[1,1]], width: 0.1 },
    { label: 'Точка', description: '', seed: [0.5,0.5], contour: null, line: null, width: null }] });
  for (const [id, data] of [['openai', openai(text)], ['gemini', gemini(text)], ['claude', claude(text)]]) {
    const parsed = exchange.parse(await ai.send(id, options, { fetch: reply(200, data) }), 'x');
    assert.deepEqual(parsed.suggestions.map(s => !!s.line), [true, false]);
  }
});

test('refused, cut and empty replies are explained', () => {
  const cases = [
    ['openai', openai('', { output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'no' }] }] }), /відмовилася/],
    ['openai', openai('{', { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } }), /обірвалася/],
    ['openai', openai('x', { status: 'incomplete', incomplete_details: { reason: 'content_filter' } }), /відмовилася/],
    ['gemini', { promptFeedback: { blockReason: 'SAFETY' } }, /відмовилася/],
    ['gemini', gemini('x', 'SAFETY'), /відмовилася/], ['gemini', gemini('{', 'MAX_TOKENS'), /обірвалася/],
    ['claude', claude('{', 'refusal'), /відмовилася/], ['claude', claude('{', 'max_tokens'), /обірвалася/],
    ['claude', claude('{', 'model_context_window_exceeded'), /обірвалася/],
    ...ids.flatMap(id => [[id, {}, /порожню/], [id, null, /порожню/]]),
  ];
  for (const [id, data, reason] of cases) assert.throws(() => ai.answer(id, data), reason);
});

test('errors are explained without the server message or the key', async () => {
  const leak = { message: 'Incorrect API key provided: ' + key };
  const cases = [
    ['openai', 401, { error: { ...leak, code: 'invalid_api_key' } }, /ключ/],
    ['gemini', 400, [{ error: { ...leak, code: 400, status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } }], /ключ/],
    ['openai', 429, { error: { ...leak, type: 'insufficient_quota' } }, /коштів/],
    ['openai', 429, { error: { ...leak, code: 'credit_balance_exhausted' } }, /коштів/],
    ['openai', 429, { error: { ...leak, code: 'rate_limit_exceeded' } }, /ліміт запитів/],
    ['gemini', 429, { error: { ...leak, status: 'RESOURCE_EXHAUSTED' } }, /ліміт запитів/],
    ['gemini', 403, { error: leak }, /доступі/], ['gemini', 404, { error: leak }, /Модель/],
    ['openai', 400, { error: { ...leak, code: 'invalid_schema', param: 'text.format' } }, /\(400, invalid_schema, text\.format\)/],
    ['gemini', 400, { error: { ...leak, code: 400, status: 'INVALID_ARGUMENT' } }, /\(400, INVALID_ARGUMENT\)/], ['openai', 503, null, /недоступний/], ['gemini', 413, 'x', /завелике/],
    ...[[401, 'authentication_error', /ключ/], [402, 'billing_error', /коштів/], [404, 'not_found_error', /Модель/],
      [413, 'request_too_large', /завелике/], [429, 'rate_limit_error', /ліміт запитів/], [529, 'overloaded_error', /недоступний/],
      [400, 'invalid_request_error', /\(400, invalid_request_error\)/]]
      .map(([status, type, reason]) => ['claude', status, { type: 'error', error: { ...leak, type } }, reason]),
    ['claude', 429, { type: 'error', error: { ...leak, type: 'rate_limit_error', details: { error_code: 'enforced_spend_limit_reached' } } }, /коштів/],
  ];
  for (const [id, status, data, reason] of cases) {
    await assert.rejects(ai.send(id, options, { fetch: reply(status, data) }), error => {
      assert.match(error.message, reason);
      assert.ok(!error.message.includes('SECRET'));
      return true;
    });
  }
});

test('cancellation, timeout and a lost network differ, and nothing is retried', async () => {
  let calls = 0;
  const hang = (url, { signal }) => new Promise((resolve, reject) => {
    calls++;
    signal.addEventListener('abort', () => reject(signal.reason));
  });
  for (const [reason, message] of [['cancel', /скасовано/], ['timeout', /вчасно/]]) {
    const controller = new AbortController();
    const pending = ai.send('openai', options, { fetch: hang, signal: controller.signal });
    controller.abort(reason);
    await assert.rejects(pending, message);
  }
  assert.equal(calls, 2);
  await assert.rejects(ai.send('gemini', options, { fetch: async () => { calls++; throw new TypeError('Failed ' + key); } }),
    error => /зв’язку/.test(error.message) && !error.message.includes(key));
  assert.equal(calls, 3);
  await assert.rejects(ai.send('gemini', options, { fetch: async () => new Response('<html>') }), /порожню/);
});

// Claude returns 400 for these keywords. A schema edit must not add one.
test('both task schemas stay inside the structured output limits of Claude', () => {
  const zones = JSON.parse(ai.request('claude', options).init.body).output_config.format.schema;
  const banned = ['minLength', 'maxLength', 'maxItems', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum',
    'multipleOf', 'oneOf', 'not', 'uniqueItems'];
  let unions = 0;
  function walk(node) {
    for (const key of banned) assert.ok(!(key in node), key);
    assert.ok(!(node.minItems > 1));
    if (Array.isArray(node.type) || node.anyOf) unions++;
    if (node.properties) {
      assert.equal(node.additionalProperties, false);
      assert.deepEqual(node.required, Object.keys(node.properties));
      Object.values(node.properties).forEach(walk);
    }
    if (node.items) walk(node.items);
  }
  for (const schema of [zones, texts.schema]) walk(schema);
  assert.ok(unions <= 16);
});
