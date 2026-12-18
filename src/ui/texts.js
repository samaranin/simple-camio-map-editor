;(function (CE) {
  'use strict';

  const texts = CE.aiTexts;
  const current = ai => ai?.texts?.items[ai.textIndex];
  const zoneOf = (state, item) => state.project.zones.find(z => z.id === item.target);

  // One proposal at a time: the current text beside the editable proposal.
  // Nothing reaches the project without a click on one field.
  function controls(state, host) {
    const ai = state.ai, items = ai.texts?.items || [];
    host.hidden = ai.task !== 'texts' || !items.length || ai.step !== 'response';
    if (host.hidden) return;
    ai.textIndex = Math.min(ai.textIndex || 0, items.length - 1);
    host.innerHTML = `
      <h2>Перевірка текстів</h2>
      <label>Пропозиції<select id="ai-texts" size="6"></select></label>
      <div id="ai-fields"></div>
      <p id="ai-text-result" role="status"></p>`;
    const list = host.querySelector('#ai-texts'), fields = host.querySelector('#ai-fields');
    const result = host.querySelector('#ai-text-result');
    const name = item => item.target === 'overview' ? 'Загальний опис карти'
      : (zoneOf(state, item)?.label || item.target);
    const caption = item => {
      const keys = item.target === 'overview' ? ['overview'] : ['label', 'description'];
      const done = keys.filter(key => item.accepted[key] || !item[key]).length === keys.length;
      return (item.gone ? '✕ ' : done ? '✓ ' : '○ ') + name(item);
    };
    items.forEach((item, i) => list.add(new Option(caption(item), i)));
    list.selectedIndex = ai.textIndex;

    function show() {
      const item = current(ai), zone = item.target === 'overview' ? null : zoneOf(state, item);
      state.selectedZoneId = zone?.id || null;
      fields.replaceChildren();
      result.textContent = item.gone ? 'Зону видалено. Її тексти не можна додати.' : '';
      const keys = item.target === 'overview' ? ['overview'] : ['label', 'description'];
      for (const key of keys) {
        if (!item[key] && !item.accepted[key]) continue;
        const now = key === 'overview' ? state.project.audio.mapDescriptionText || '' : zone?.[key] || '';
        const block = document.createElement('fieldset');
        block.innerHTML = `<legend></legend><p class="ai-now"></p>
          <label>Пропозиція${key === 'label' ? '<input>' : '<textarea rows="3"></textarea>'}</label><button class="primary"></button>`;
        block.querySelector('legend').textContent = { overview: 'Загальний опис', label: 'Назва', description: 'Детальний опис' }[key];
        block.querySelector('.ai-now').textContent = 'Зараз: ' + (now.trim() || 'порожньо');
        const field = block.querySelector('input, textarea'), button = block.querySelector('button');
        field.id = 'ai-text-' + key;
        field.maxLength = key === 'label' ? 160 : 2000;
        field.value = item[key];
        field.disabled = item.accepted[key] || item.gone;
        button.id = 'ai-take-' + key;
        button.textContent = item.accepted[key] ? 'Додано' : now.trim() ? 'Замінити' : 'Додати';
        button.disabled = field.disabled;
        field.oninput = () => {
          // Typing is one undo step and must not rebuild the field.
          ai.texts = texts.update(ai.texts, ai.textIndex, { [key]: field.value });
          CE.app.record(field);
        };
        button.onclick = () => take(key);
        fields.append(block);
      }
      CE.app.redraw();
    }

    function take(key) {
      try {
        const change = texts.accept(state.project, ai.texts, ai.textIndex, key);
        if (change.zones) state.project.zones = change.zones;
        if (change.overview !== undefined) state.project.audio.mapDescriptionText = change.overview;
        ai.texts = change.data;
        ai.message = 'Текст додано до карти.';
        CE.app.notify();
        CE.app.redraw();
        document.getElementById('ai-texts')?.focus({ preventScroll: true });
      } catch (error) {
        result.textContent = error.message;
      }
    }

    list.onchange = () => {
      ai.textIndex = list.selectedIndex;
      show();
    };
    show();
  }

  CE.textsTool = { controls };
})(globalThis.CamioEditor);
