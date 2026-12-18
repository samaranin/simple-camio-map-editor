;(function (global) {
  'use strict';

  const providers = {
    openai: {
      name: 'OpenAI', host: 'api.openai.com', model: 'gpt-6.2-sol',
      models: ['gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6.3-astra'],
      note: 'За умовами OpenAI дані з API не використовуються для навчання без вашої згоди й можуть зберігатися до 30 днів.',
    },
    gemini: {
      name: 'Google Gemini', host: 'generativelanguage.googleapis.com', model: 'gemini-4-hydrogen',
      models: ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-4-carbon'],
      note: 'Лише для користувачів від 18 років. На безплатному тарифі Google може використовувати ваші дані для поліпшення продуктів, їх можуть переглядати люди.',
    },
  };
  // Caps the cost of one request. A map with 100 contours needs far less.
  const maxTokens = 32000;
  const maxBody = 19 * 1024 * 1024;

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
    const { host } = providers[id];
    if (!/^[\x21-\x7e]{8,512}$/.test(key)) throw new Error('Введіть API-ключ без пробілів.');
    if (!/^[\w.-]{1,100}$/.test(model)) throw new Error('Перевірте назву моделі.');
    const [url, auth, body] = id === 'openai' ? ['/v1/responses', { Authorization: 'Bearer ' + key }, {
      model, store: false, max_output_tokens: maxTokens,
      input: [{ role: 'user', content: [
        { type: 'input_text', text: prompt },
        { type: 'input_image', image_url: image, detail: 'high' },
      ] }],
      text: { format: { type: 'json_schema', name: task.name, strict: true, schema: task.schema } },
    }] : ['/v1beta/models/' + model + ':generateContent', { 'x-goog-api-key': key }, {
      contents: [{ role: 'user', parts: [
        { text: prompt },
        { inlineData: { mimeType: 'image/png', data: image.slice(image.indexOf(',') + 1) } },
      ] }],
      generationConfig: { responseMimeType: 'application/json', maxOutputTokens: maxTokens },
    }];
    const text = JSON.stringify(body);
    if (text.length > maxBody) throw new Error('Зображення завелике для прямого запиту. Використайте ручний обмін.');
    return { url: 'https://' + host + url, init: {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...auth }, body: text,
      credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', redirect: 'error',
    } };
  }

  // Never show the server's own message: OpenAI repeats a part of the key in it.
  function failure(id, status, data) {
    const { name } = providers[id], error = (Array.isArray(data) ? data[0] : data)?.error || {};
    const codes = [error.code, error.type, error.status, ...(Array.isArray(error.details) ? error.details : []).map(d => d?.reason)].join(' ');
    if (status === 401 || /API_KEY_INVALID|invalid_api_key/.test(codes)) return name + ' не прийняв ключ. Перевірте його. Новий ключ може запрацювати за хвилину.';
    if (status === 402 || /insufficient_quota|credit_balance|spend_limit|usage_limit/.test(codes)) return 'На рахунку ' + name + ' бракує коштів або вичерпано ліміт витрат.';
    if (status === 403) return name + ' відмовив у доступі. Перевірте права ключа, тариф і доступність у вашій країні.';
    if (status === 404) return 'Модель не знайдено. Перевірте її назву.';
    if (status === 413) return 'Зображення завелике для ' + name + '. Використайте ручний обмін.';
    if (status === 429) return 'Перевищено ліміт запитів ' + name + '. Зачекайте й спробуйте ще раз.';
    if (status >= 500) return name + ' тимчасово недоступний. Спробуйте пізніше.';
    // Short machine codes help to find the cause and cannot hold a sentence.
    const hints = [error.code, error.param, error.status].filter(v => typeof v === 'string' && /^[\w.[\]-]{1,60}$/.test(v));
    return name + ' не прийняв запит (' + [status, ...hints].join(', ') + '). Перевірте, чи модель підтримує зображення.';
  }

  /** Take the reply text out of a successful response. */
  function answer(id, data) {
    let text = '', cut = false, refused = false;
    if (id === 'openai') {
      const parts = (data?.output || []).filter(item => item.type === 'message').flatMap(item => item.content || []);
      text = parts.filter(part => part.type === 'output_text').map(part => part.text).join('');
      refused = parts.some(part => part.type === 'refusal') || data?.incomplete_details?.reason === 'content_filter';
      cut = data?.status === 'incomplete';
    } else {
      const candidate = data?.candidates?.[0], reason = candidate?.finishReason;
      text = (candidate?.content?.parts || []).filter(part => !part.thought).map(part => part.text || '').join('');
      cut = reason === 'MAX_TOKENS';
      refused = !!data?.promptFeedback?.blockReason || (!!reason && !cut && reason !== 'STOP');
    }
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
