;(function (CE) {
  'use strict';

  const exchange = CE.aiExchange, texts = CE.aiTexts;

  // Re-encode the source without camera metadata, user labels or routes.
  // Grid lines live only in the copy prepared for the external service.
  function grid(image) {
    const canvas = document.createElement('canvas');
    const ratio = Math.min(1, 2048 / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
    const ctx = canvas.getContext('2d');
    const { width, height } = canvas;
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(image, 0, 0, width, height);
    ctx.strokeStyle = '#0069c98c';
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    for (let i = 1; i < 10; i++) {
      ctx.moveTo(width * i / 10, 0);
      ctx.lineTo(width * i / 10, height);
      ctx.moveTo(0, height * i / 10);
      ctx.lineTo(width, height * i / 10);
    }
    ctx.stroke();
    return canvas;
  }

  // Both ways in, manual and direct, end here. Throws on a bad reply.
  // The reply names its kind, so a late or pasted reply opens the right review.
  function accept(state, text) {
    const { ai } = state;
    if (exchange.decode(text)?.kind === texts.KIND) {
      const data = texts.start(texts.parse(text, ai.id, state.project.zones.map(z => z.id)), state.project);
      if (!data.items.length) throw new Error('AI не запропонував нових текстів.');
      ai.texts = data;
      ai.textIndex = 0;
      ai.task = 'texts';
      ai.raw = text;
      ai.message = 'Пропозицій текстів — ' + data.items.length + '.';
      return;
    }
    const data = exchange.parse(text, ai.id);
    if (!data.suggestions.length) throw new Error('AI не запропонував зон.');
    ai.data = CE.review.start(data, ai.data);
    ai.raw = text;
    ai.index = 0;
    ai.task = 'zones';
    CE.reviewTool.cancel(state);
    ai.message = 'Пропозицій у чернетці — ' + data.suggestions.length + '.';
  }

  const explain = (state, error) => error.message
    + (state.ai.data || state.ai.texts ? ' Попередню чернетку збережено.' : '');

  // A reply from a provider. Keep a bad one in the field, so a person can fix it.
  function receive(state, text) {
    const { ai } = state;
    ai.step = 'response';
    try {
      accept(state, text);
    } catch (error) {
      ai.raw = text.length <= exchange.maxBytes ? text : '';
      ai.message = explain(state, error);
    }
    CE.app.notify();
    CE.app.redraw();
    if (state.mode === 'ai') ['ai-list', 'ai-texts', 'ai-raw'].map(id => document.getElementById(id)).find(Boolean).focus({ preventScroll: true });
  }

  function controls(state, panel) {
    const ai = state.ai ||= {
      id: exchange.reference(state.project.image.dataUrl), type: 'plan', language: 'uk',
      step: 'request', raw: '', index: 0, tolerance: 24, task: 'zones', scope: 'empty', textIndex: 0,
    };
    const writing = ai.task === 'texts';
    const block = document.createElement('section');
    block.id = 'ai';
    block.innerHTML = `
      <h2>AI-асистент</h2>
      <div class="ai-steps">
        <button id="ai-request">1. Запит</button>
        <button id="ai-response">2. Відповідь</button>
      </div>
      <div id="ai-prepare">
        <label>Завдання<select id="ai-task">
          <option value="zones">Знайти зони</option><option value="texts">Написати описи</option>
        </select></label>
        <p>Додайте PNG та текст запиту до чату з AI, який підтримує зображення.</p>
        <label id="ai-scope-field">Які зони описати<select id="ai-scope">
          <option value="empty">Зони без детального опису</option><option value="all">Усі зони</option>
        </select></label>
        <p id="ai-sent"></p>
        <label id="ai-type-field">Тип зображення<select id="ai-type"></select></label>
        <label id="ai-language-field">Мова запиту й підписів<select id="ai-language">
          <option value="uk">Українська</option><option value="en">English</option>
        </select></label>
        <button id="ai-image" class="primary">Завантажити PNG із сіткою</button>
        <label>Запит для AI<textarea id="ai-prompt" readonly rows="5"></textarea></label>
        <button id="ai-copy">Копіювати запит</button>
        <p class="ai-note">Перед передачею сторонньому сервісу перевірте, чи немає на карті приватних даних.</p>
        <details id="ai-direct"></details>
      </div>
      <div id="ai-receive">
        <label id="ai-view-field">Огляд<select id="ai-view">
          <option value="zones">Пропозиції зон</option><option value="texts">Пропозиції текстів</option>
        </select></label>
        <label>Відповідь AI<textarea id="ai-raw" rows="4" spellcheck="false" placeholder="Вставте JSON із чату"></textarea></label>
        <button id="ai-import" class="primary">Перевірити JSON</button>
        <label class="btn">З файлу<input type="file" id="ai-file" accept=".json,application/json"></label>
        <div id="ai-preview"></div>
        <div id="ai-texts-review"></div>
        <p class="ai-note" id="ai-receive-note"></p>
      </div>
      <p id="ai-status" role="status"></p>`;
    panel.prepend(block);
    const get = id => block.querySelector('#ai-' + id);
    const status = get('status'), prompt = get('prompt'), raw = get('raw');
    function step(value) {
      ai.step = value;
      status.textContent = '';
      if (value === 'request') get('copy').after(status);
      else get('preview').before(status);
      get('prepare').hidden = value !== 'request';
      get('receive').hidden = value !== 'response';
      for (const key of ['request', 'response']) get(key).setAttribute('aria-pressed', key === value);
      CE.reviewTool.controls(state, get('preview'));
      CE.textsTool.controls(state, get('texts-review'));
      CE.app.redraw();
    }
    get('request').onclick = () => step('request');
    get('response').onclick = () => step('response');
    for (const [value, names] of Object.entries(exchange.types)) get('type').add(new Option(names[0], value));
    get('type').value = ai.type;
    get('language').value = ai.language;
    get('task').value = ai.task;
    get('scope').value = ai.scope;
    // Descriptions take their language from the map. Zones keep their own choice.
    get('type-field').hidden = get('language-field').hidden = writing;
    get('scope-field').hidden = get('sent').hidden = !writing;
    get('view-field').hidden = !(ai.data && ai.texts);
    get('view').value = ai.task;
    get('receive-note').textContent = writing
      ? 'До проєкту потрапляють лише тексти, які ви додали кнопкою. Кожне поле додається окремо.'
      : 'До проєкту й експорту потрапляють лише підтверджені зони. Решту збережіть у чернетку JSON до зміни карти або закриття вкладки.';
    let ids = [];
    function update() {
      ai.type = get('type').value;
      ai.language = get('language').value;
      ai.scope = get('scope').value;
      if (writing) {
        ids = texts.pick(state.project, ai.scope);
        prompt.value = texts.prompt({ project: state.project, imageId: ai.id, ids });
        get('sent').textContent = 'У запиті — зон: ' + ids.length + '. Також PNG карти із сіткою.'
          + (state.project.zones.length > texts.MAX_ZONES && ai.scope === 'all' ? ' Надсилаються перші ' + texts.MAX_ZONES + ' зон.' : '');
      } else {
        prompt.value = exchange.prompt(ai.type, ai.language, ai.id);
      }
      status.textContent = '';
    }
    get('type').onchange = get('language').onchange = update;
    // The consent text names the number of zones, so build the panel again.
    get('scope').onchange = () => {
      ai.scope = get('scope').value;
      CE.app.notify();
    };
    get('task').onchange = get('view').onchange = event => {
      ai.task = event.target.value;
      CE.reviewTool.cancel(state);
      CE.app.notify();
      CE.app.redraw();
    };
    update();
    get('copy').onclick = async () => {
      try {
        await navigator.clipboard.writeText(prompt.value);
        status.textContent = 'Запит скопійовано.';
      } catch {
        prompt.focus();
        prompt.select();
        status.textContent = 'Текст виділено. Скопіюйте його вручну.';
      }
    };
    get('image').onclick = () => {
      try {
        grid(state.image).toBlob(blob => {
          if (blob) CE.exporter.download(blob, 'map-' + ai.id + '.png');
          else status.textContent = 'Не вдалося створити PNG.';
        }, 'image/png');
      } catch {
        status.textContent = 'Браузер не зміг підготувати зображення.';
      }
    };

    CE.direct.controls(state, get('direct'), {
      image: () => grid(state.image).toDataURL('image/png'),
      prompt: () => prompt.value,
      schema: writing ? { name: 'map_texts', schema: texts.schema } : undefined,
      // The consent names exactly what the request holds.
      consent: writing
        ? (name, host) => 'Після натискання кнопки PNG карти із сіткою та запит вище буде надіслано до ' + name
          + ' (' + host + '). У запиті є ID, назви, детальні описи й положення зон: ' + ids.length
          + '. Маршрути, масштаб, загальний опис і записи не надсилаються. Запит може бути платним.'
        : (name, host) => 'Після натискання кнопки PNG карти із сіткою та запит вище буде надіслано до ' + name
          + ' (' + host + '). Ваші зони, підписи й маршрути не надсилаються. Запит може бути платним.',
    });

    let revision = 0;
    raw.value = ai.raw;
    raw.oninput = () => {
      revision++;
      ai.raw = raw.value.length <= exchange.maxBytes ? raw.value : '';
      status.textContent = raw.value.length > exchange.maxBytes ? 'Відповідь перевищує 512 КіБ.'
        : ai.data ? 'Перевірте новий JSON, щоб оновити чернетку.' : '';
    };
    function read(text) {
      try {
        accept(state, text);
        CE.app.notify();
        CE.app.redraw();
      } catch (error) {
        status.textContent = explain(state, error);
      }
    }
    get('import').onclick = () => { revision++; read(raw.value); };
    get('file').onchange = async event => {
      const file = event.target.files[0];
      event.target.value = '';
      if (!file) return;
      const current = ++revision;
      try {
        if (file.size > exchange.maxBytes) throw new Error('Файл перевищує 512 КіБ.');
        const text = await file.text();
        if (current === revision && block.isConnected) read(text);
      } catch (error) {
        if (current === revision) status.textContent = error.message;
      }
    };
    step(ai.step);
    // The import rebuilds this panel. Show its result once.
    status.textContent = ai.message || '';
    ai.message = '';
  }

  CE.ai = { controls, receive };
})(globalThis.CamioEditor);
