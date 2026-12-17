;(function (CE) {
  'use strict';

  const { providers, send } = CE.aiProviders;
  const TIMEOUT = 5 * 60 * 1000;

  // Keys live only in this closure: not in the state, storage or any file.
  const keys = {}, models = {};
  let id = 'openai', open = false, job = null, message = '';

  function cancel(reason = 'cancel') {
    job?.controller.abort(reason);
    job = null;
  }

  function controls(state, host, { image, prompt }) {
    const ai = state.ai;
    host.innerHTML = `
      <summary>Надіслати напряму з ключем API</summary>
      <p>Необов’язково. Потрібен ваш власний ключ API. Без нього скористайтеся кнопками вище.</p>
      <label>Провайдер<select id="ai-provider"></select></label>
      <label>Модель<input id="ai-model" list="ai-models" maxlength="100" autocomplete="off" spellcheck="false"></label>
      <datalist id="ai-models"></datalist>
      <label>Ключ API<input type="password" id="ai-key" maxlength="512" autocomplete="off" spellcheck="false" data-1p-ignore data-lpignore="true"></label>
      <button id="ai-forget">Очистити ключ</button>
      <p class="ai-note">Ключ зберігається лише в пам’яті цієї вкладки. Розширення браузера можуть його прочитати. Створіть окремий ключ із малим лімітом витрат.</p>
      <p class="ai-note" id="ai-consent"></p>
      <button id="ai-send" class="primary"></button>
      <button id="ai-cancel">Скасувати запит</button>
      <p id="ai-progress" role="status"></p>`;
    host.open = open;
    host.ontoggle = () => { open = host.open; };
    const get = name => host.querySelector('#ai-' + name);
    const provider = get('provider'), model = get('model'), key = get('key');
    for (const [value, { name }] of Object.entries(providers)) provider.add(new Option(name, value));

    function show() {
      const { name, host: domain, note } = providers[id];
      provider.value = id;
      model.value = models[id] ?? providers[id].model;
      key.value = keys[id] || '';
      get('models').replaceChildren(...providers[id].models.map(value => new Option(value, value)));
      get('consent').textContent = 'Після натискання кнопки PNG карти із сіткою та запит вище буде надіслано до ' + name
        + ' (' + domain + '). Ваші зони, підписи й маршрути не надсилаються. Запит може бути платним. ' + note;
      get('send').textContent = 'Надіслати до ' + name;
      for (const field of [provider, model, key, get('forget'), get('send')]) field.disabled = !!job;
      get('cancel').hidden = !job;
      get('progress').textContent = job ? 'Чекаємо на відповідь ' + name + '…' : message;
    }
    provider.onchange = () => { id = provider.value; message = ''; show(); };
    model.oninput = () => { models[id] = model.value.trim(); };
    key.oninput = () => { keys[id] = key.value.trim(); };
    get('forget').onclick = () => {
      delete keys[id];
      message = 'Ключ очищено.';
      show();
    };
    get('cancel').onclick = () => cancel();

    get('send').onclick = async () => {
      if (job) return;
      const current = job = { controller: new AbortController() };
      const timer = setTimeout(() => current.controller.abort('timeout'), TIMEOUT);
      message = '';
      show();
      get('cancel').focus();
      let text = '';
      try {
        text = await send(id, { model: models[id] ?? providers[id].model, key: keys[id] || '', prompt: prompt(), image: image() },
          { signal: current.controller.signal });
      } catch (error) {
        message = error.message;
      }
      clearTimeout(timer);
      if (job === current) job = null;
      // Another map is open now. Its review must not get this reply.
      if (state.ai !== ai) {
        message = '';
        return;
      }
      if (text) CE.ai.receive(state, text);
      else if (state.mode === 'ai') CE.app.notify();
    };
    show();
  }

  // The back button can restore a page from memory together with its keys.
  window.addEventListener('pagehide', () => {
    cancel();
    for (const name of Object.keys(keys)) delete keys[name];
    const field = document.getElementById('ai-key');
    if (field) field.value = '';
  });

  CE.direct = { controls, cancel };
})(globalThis.CamioEditor);
