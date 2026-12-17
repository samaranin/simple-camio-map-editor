;(function (CE) {
  'use strict';

  const exchange = CE.aiExchange;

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

  function marker(ctx, state, scale) {
    const ai = state.ai;
    const item = ai?.data?.suggestions[ai.index];
    if (!item || ai.step !== 'response') return;
    const [x,y] = exchange.pixel(item.seed, state.project.image);
    ctx.save();
    // Thin outlines for the rest of the list. The selected contour is the draft.
    ctx.strokeStyle = '#7234ad';
    ctx.lineWidth = 1.5 / scale;
    ai.shapes.forEach((shape, i) => {
      if (!shape || shape.polygon.length < 2 || (i === ai.index && state.draft?.region)) return;
      ctx.setLineDash(shape.problem ? [2 / scale, 4 / scale] : []);
      ctx.beginPath();
      for (const point of shape.polygon) ctx.lineTo(...point);
      ctx.closePath();
      ctx.stroke();
    });
    ctx.setLineDash([]);
    ctx.translate(x + 0.5, y + 0.5);
    ctx.scale(1 / scale, 1 / scale);
    ctx.beginPath();
    ctx.arc(0, 0, 9, 0, 2 * Math.PI);
    ctx.strokeStyle = 'white';
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.strokeStyle = '#7234ad';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = '#7234ad';
    ctx.fillRect(-2, -2, 4, 4);
    ctx.restore();
  }

  function controls(state, panel) {
    const ai = state.ai ||= {
      id: exchange.reference(state.project.image.dataUrl), type: 'plan', language: 'uk',
      step: 'request', raw: '', index: 0, tolerance: 24,
    };
    const block = document.createElement('section');
    block.id = 'ai';
    block.innerHTML = `
      <h2>AI-асистент</h2>
      <div class="ai-steps">
        <button id="ai-request">1. Запит</button>
        <button id="ai-response">2. Відповідь</button>
      </div>
      <div id="ai-prepare">
        <p>Додайте PNG та текст запиту до чату з AI, який підтримує зображення.</p>
        <label>Тип зображення<select id="ai-type"></select></label>
        <label>Мова запиту й підписів<select id="ai-language">
          <option value="uk">Українська</option><option value="en">English</option>
        </select></label>
        <button id="ai-image" class="primary">Завантажити PNG із сіткою</button>
        <label>Запит для AI<textarea id="ai-prompt" readonly rows="5"></textarea></label>
        <button id="ai-copy">Копіювати запит</button>
        <p class="ai-note">Перед передачею сторонньому сервісу перевірте, чи немає на карті приватних даних.</p>
      </div>
      <div id="ai-receive">
        <label>Відповідь AI<textarea id="ai-raw" rows="4" spellcheck="false" placeholder="Вставте JSON із чату"></textarea></label>
        <button id="ai-import" class="primary">Перевірити JSON</button>
        <label class="btn">З файлу<input type="file" id="ai-file" accept=".json,application/json"></label>
        <div id="ai-preview" hidden>
          <h2>Чернетка пропозицій</h2>
          <label>Виберіть пропозицію<select id="ai-list"></select></label>
          <p id="ai-description"></p>
          <label>Допуск кольору <output></output><input type="range" min="0" max="150" id="ai-range"></label>
          <button id="ai-outline" class="primary">Контур за кольором</button>
          <button id="ai-contour">Контур від AI</button>
          <p id="ai-result" role="status"></p>
          <button id="ai-save">Зберегти чернетку JSON</button>
        </div>
        <p class="ai-note">Пропозиції не входять до проєкту й експорту. Збережіть JSON окремо до зміни карти або закриття вкладки.</p>
      </div>
      <p id="ai-status" role="status"></p>`;
    panel.prepend(block);
    const get = id => block.querySelector('#ai-' + id);
    const status = get('status'), prompt = get('prompt'), raw = get('raw'), list = get('list');
    function step(value) {
      ai.step = value;
      status.textContent = '';
      if (value === 'request') get('copy').after(status);
      else get('preview').before(status);
      get('prepare').hidden = value !== 'request';
      get('receive').hidden = value !== 'response';
      for (const key of ['request', 'response']) get(key).setAttribute('aria-pressed', key === value);
      select();
    }
    get('request').onclick = () => step('request');
    get('response').onclick = () => step('response');
    for (const [value, names] of Object.entries(exchange.types)) get('type').add(new Option(names[0], value));
    get('type').value = ai.type;
    get('language').value = ai.language;
    function update() {
      ai.type = get('type').value;
      ai.language = get('language').value;
      prompt.value = exchange.prompt(ai.type, ai.language, ai.id);
      status.textContent = '';
    }
    get('type').onchange = get('language').onchange = update;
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

    function select() {
      state.draft = null;
      get('result').textContent = '';
      ai.index = list.selectedIndex;
      const item = ai.data?.suggestions[ai.index];
      get('description').textContent = item?.description || '';
      const shape = item && ai.shapes[ai.index];
      get('contour').hidden = !shape;
      if (shape && ai.step === 'response') {
        if (!shape.problem) state.draft = { region: { polygon: shape.polygon, rings: [] } };
        get('result').textContent = shape.problem ? shape.problem + ' Спробуйте контур за кольором.'
          : 'Пунктир показує контур від AI. Перевірте його на карті.';
      }
      CE.app.redraw();
    }
    function populate() {
      list.replaceChildren();
      const items = ai.data?.suggestions || [];
      get('preview').hidden = !items.length;
      items.forEach((item, i) => list.add(new Option((i + 1) + '. ' + item.label, i)));
      list.selectedIndex = ai.index;
      select();
    }
    list.onchange = get('contour').onclick = select;
    const range = get('range'), output = block.querySelector('output');
    range.value = output.value = ai.tolerance;
    range.oninput = () => {
      ai.tolerance = Number(range.value);
      output.value = range.value;
      select();
    };
    get('outline').onclick = () => {
      state.draft = null;
      try {
        const point = exchange.pixel(ai.data.suggestions[ai.index].seed, state.project.image);
        const region = CE.region.select(CE.regionTool.pixels(state), ...point, ai.tolerance);
        state.draft = { region };
        const fraction = region.count / (state.project.image.width * state.project.image.height);
        get('result').textContent = fraction > 0.75 ? 'Виділено понад 75% карти. Перевірте фон.'
          : 'Пунктир показує запропоновані межі. Перевірте їх на карті.';
      } catch (error) {
        get('result').textContent = error.message;
      }
      CE.app.redraw();
    };
    get('save').onclick = () => CE.exporter.download(
      new Blob([JSON.stringify(ai.data, null, 2)], { type: 'application/json' }), 'suggestions-' + ai.id + '.json');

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
        const data = exchange.parse(text, ai.id);
        if (!data.suggestions.length) throw new Error('AI не запропонував зон.');
        ai.data = data;
        ai.shapes = data.suggestions.map(item => exchange.shape(item, state.project.image));
        ai.raw = raw.value = text;
        ai.index = 0;
        populate();
        status.textContent = 'Пропозицій у чернетці — ' + data.suggestions.length + '.';
      } catch (error) {
        status.textContent = error.message + (ai.data ? ' Попередню чернетку збережено.' : '');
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
    populate();
    step(ai.step);
  }

  CE.ai = { controls, marker };
})(globalThis.CamioEditor);
