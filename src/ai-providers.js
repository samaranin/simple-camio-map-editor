;(function (global) {
  'use strict';

  // One entry per provider: where the request goes, how it is built and how the
  // reply is read. `read` returns the text and whether it was refused or cut.
  const providers = {
    openai: {
      name: 'OpenAI', host: 'api.openai.com', model: 'gpt-6.2-sol',
      models: ['gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6.3-astra'],
      note: 'За умовами OpenAI дані з API не використовуються для навчання без вашої згоди й можуть зберігатися до 30 днів.',
      path: () => '/v1/responses',
      auth: key => ({ Authorization: 'Bearer ' + key }),
      body: ({ model, prompt, image, task }) => ({
        model, store: false, max_output_tokens: maxTokens,
        input: [{ role: 'user', content: [
          { type: 'input_text', text: prompt },
          { type: 'input_image', image_url: image, detail: 'high' },
        ] }],
        text: { format: { type: 'json_schema', name: task.name, strict: true, schema: task.schema } },
      }),
      read(data) {
        const parts = (data?.output || []).filter(item => item.type === 'message').flatMap(item => item.content || []);
        return {
          text: parts.filter(part => part.type === 'output_text').map(part => part.text).join(''),
          refused: parts.some(part => part.type === 'refusal') || data?.incomplete_details?.reason === 'content_filter',
          cut: data?.status === 'incomplete',
        };
      },
    },
    gemini: {
      name: 'Google Gemini', host: 'generativelanguage.googleapis.com', model: 'gemini-4-hydrogen',
      models: ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-4-carbon'],
      note: 'Лише для користувачів від 18 років. На безплатному тарифі Google може використовувати ваші дані для поліпшення продуктів, їх можуть переглядати люди.',
      path: model => '/v1beta/models/' + model + ':generateContent',
      auth: key => ({ 'x-goog-api-key': key }),
      body: ({ prompt, image }) => ({
        contents: [{ role: 'user', parts: [
          { text: prompt },
          { inlineData: { mimeType: 'image/png', data: base64(image) } },
        ] }],
        generationConfig: { responseMimeType: 'application/json', maxOutputTokens: maxTokens },
      }),
      read(data) {
        const candidate = data?.candidates?.[0], reason = candidate?.finishReason, cut = reason === 'MAX_TOKENS';
        return {
          text: (candidate?.content?.parts || []).filter(part => !part.thought).map(part => part.text || '').join(''),
          refused: !!data?.promptFeedback?.blockReason || (!!reason && !cut && reason !== 'STOP'),
          cut,
        };
      },
    },
    claude: {
      name: 'Claude', host: 'api.anthropic.com', model: 'claude-opus-5-5',
      models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'],
      note: 'Умови Anthropic для API призначені для організацій, не для особистого використання. За ними Anthropic не навчає моделі на даних із запитів.',
      // Claude takes images up to 10 MB in base64.
      maxBody: 10 * 1024 * 1024,
      path: () => '/v1/messages',
      // Anthropic asks browser clients to confirm that the key is the person's own.
      auth: key => ({ 'x-api-key': key, 'anthropic-version': '2026-10-21', 'anthropic-dangerous-direct-browser-access': 'true' }),
      // No `fallbacks`: a refusal is explained, and the person decides whether to pay for another model.
      body: ({ model, prompt, image, task }) => ({
        model, max_tokens: maxTokens,
        output_config: { effort: 'medium', format: { type: 'json_schema', schema: task.schema } },
        messages: [{ role: 'user', content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: base64(image) } },
          { type: 'text', text: prompt },
        ] }],
      }),
      read(data) {
        return {
          text: (data?.content || []).filter(block => block.type === 'text').map(block => block.text).join(''),
          refused: data?.stop_reason === 'refusal',
          cut: ['max_tokens', 'model_context_window_exceeded'].includes(data?.stop_reason),
        };
      },
    },
  };
  // Caps the cost of one request. A map with 100 contours needs far less.
  const maxTokens = 32000;
  const maxBody = 19 * 1024 * 1024;
  const base64 = image => image.slice(image.indexOf(',') + 1);

  // Strict mode wants every field, so an absent shape is null. The parser
  // reads null as absent and checks all limits again.
  const numbers = { type: 'array', items: { type: 'number' } };
  const path = { type: ['array', 'null'], items: numbers };
  const object = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
  const schema = object({
    version: { type: 'integer' },
    imageId: { type: 'string' },
    suggestions: { type: 'array', items: object({
      label: { type: 'string' }, description: { type: 'string' }, seed: numbers,
      contour: path, line: path, width: { type: ['number', 'null'] },
    }) },
  });

  /** Build one request. The key goes only to a header, never to the URL. */
  // The task gives its own schema. Without one, the request finds zones.
  function request(id, { model, key, prompt, image, schema: task = { name: 'map_suggestions', schema } }) {
    const provider = providers[id];
    if (!/^[\x21-\x7e]{8,512}$/.test(key)) throw new Error('Введіть API-ключ без пробілів.');
    if (!/^[\w.-]{1,100}$/.test(model)) throw new Error('Перевірте назву моделі.');
    const text = JSON.stringify(provider.body({ model, prompt, image, task }));
    if (text.length > (provider.maxBody || maxBody)) {
      throw new Error('Зображення завелике для прямого запиту. Використайте ручний обмін.');
    }
    return { url: 'https://' + provider.host + provider.path(model), init: {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...provider.auth(key) }, body: text,
      credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', redirect: 'error',
    } };
  }

  // Never show the server's own message: OpenAI repeats a part of the key in it.
  function failure(id, status, data) {
    const { name } = providers[id], error = (Array.isArray(data) ? data[0] : data)?.error || {};
    const details = error.details, codes = [error.code, error.type, error.status, details?.error_code,
      ...(Array.isArray(details) ? details : []).map(d => d?.reason)].join(' ');
    if (status === 401 || /API_KEY_INVALID|invalid_api_key/.test(codes)) return name + ' не прийняв ключ. Перевірте його. Новий ключ може запрацювати за хвилину.';
    if (status === 402 || /insufficient_quota|credit_balance|spend_limit|usage_limit/.test(codes)) return 'На рахунку ' + name + ' бракує коштів або вичерпано ліміт витрат.';
    if (status === 403) return name + ' відмовив у доступі. Перевірте права ключа, тариф і доступність у вашій країні.';
    if (status === 404) return 'Модель не знайдено. Перевірте її назву.';
    if (status === 413) return 'Зображення завелике для ' + name + '. Використайте ручний обмін.';
    if (status === 429) return 'Перевищено ліміт запитів ' + name + '. Зачекайте й спробуйте ще раз.';
    if (status >= 500) return name + ' тимчасово недоступний. Спробуйте пізніше.';
    // Short machine codes help to find the cause and cannot hold a sentence.
    const hints = [error.code, error.param, error.status, error.type].filter(v => typeof v === 'string' && /^[\w.[\]-]{1,60}$/.test(v));
    return name + ' не прийняв запит (' + [status, ...hints].join(', ') + '). Перевірте, чи модель підтримує зображення.';
  }

  /** Take the reply text out of a successful response. */
  function answer(id, data) {
    const { text, refused, cut } = providers[id].read(data);
    if (refused) throw new Error('Модель відмовилася аналізувати це зображення.');
    if (cut) throw new Error('Відповідь обірвалася через обмеження довжини. Спробуйте іншу модель.');
    if (!text.trim()) throw new Error('Модель повернула порожню відповідь.');
    return text;
  }

  /** One attempt. Retries could charge the person again without a question. */
  async function send(id, options, { signal, fetch = global.fetch } = {}) {
    const { name } = providers[id], { url, init } = request(id, options);
    let response, data;
    try {
      response = await fetch(url, { ...init, signal });
      data = await response.json().catch(error => {
        if (signal?.aborted) throw error;
        return null;
      });
    } catch {
      if (signal?.aborted) throw new Error(signal.reason === 'timeout'
        ? name + ' не відповів вчасно. Запит міг бути оплачений.' : 'Запит скасовано. Він міг бути оплачений.');
      throw new Error('Немає зв’язку з ' + name + '. Перевірте інтернет і блокувальники в браузері.');
    }
    if (!response.ok) throw new Error(failure(id, response.status, data));
    return answer(id, data);
  }

  const api = { providers, request, failure, answer, send };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else global.CamioEditor.aiProviders = api;
})(globalThis);
