;(function (CE) {
  'use strict';

  function pixels(state, zones = state.project.zones) {
    const { width, height } = state.project.image;
    if (width * height > 8000000 || width > 8192 || height > 8192) {
      throw new Error('Завелике зображення. Скористайтеся режимом «Створити з фотографії» або обведіть зону вручну.');
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(state.guide || state.image, 0, 0);
    const image = ctx.getImageData(0, 0, width, height);
    // Protect existing coverage using the same pixel centers as the exporter.
    // This temporary copy lives only for the current preview.
    if (zones.length) {
      const mask = CE.raster.rasterize({ ...state.project, zones }).data;
      for (let i = 0; i < mask.length; i += 4) {
        if (mask[i] !== 255 || mask[i + 1] !== 255 || mask[i + 2] !== 255) image.data[i + 3] = 0;
      }
    }
    return image;
  }

  function cancel(state) {
    state.draft = null;
    CE.app.notify();
    CE.app.redraw();
  }

  function accept(state) {
    if (!state.draft?.region) return;
    const { polygon, rings } = state.draft.region;
    const zones = state.project.zones;
    let color;
    try {
      color = CE.palette.allocate(zones.map(z => z.color));
    } catch {
      document.getElementById('region-status').textContent = 'Немає вільних кольорів для нової зони.';
      return;
    }
    const zone = { id: CE.project.nextZoneId(zones), label: '', color, polygon };
    if (rings.length) zone.rings = rings;
    zones.push(zone);
    state.selectedZoneId = zone.id;
    state.draft = null;
    CE.app.notify();
    CE.app.redraw();
    const input = document.querySelector('#zone-list').querySelectorAll('input')[zones.length - 1];
    input.focus({ preventScroll: true });
    input.scrollIntoView({ block: 'nearest' });
  }

  function pick(state, point) {
    const [x, y] = point.map(Math.floor);
    const { width, height } = state.project.image;
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const source = state.draft?.source;
    state.draft = { source, x, y };
    document.getElementById('side').scrollTop = 0;
    preview(state);
  }

  function preview(state) {
    const draft = state.draft;
    const status = document.getElementById('region-status');
    draft.region = null;
    try {
      draft.source ||= pixels(state);
      draft.region = CE.region.select(draft.source, draft.x, draft.y, state.tolerance, state.cleanSpecks);
      const percent = 100 * draft.region.count / (draft.source.width * draft.source.height);
      status.textContent = 'Виділено ' + (percent < 0.1 ? '<0,1' : percent.toLocaleString('uk-UA', { maximumFractionDigits: 1 }))
        + '% карти.' + (percent > 75 ? ' Перевірте, чи не вибрано фон.' : '');
    } catch (error) {
      status.textContent = error.message;
    }
    document.getElementById('region-add').disabled = !draft.region;
    document.getElementById('region-cancel').disabled = false;
    CE.app.redraw();
  }

  function controls(state, panel) {
    state.tolerance ??= 24;
    const block = document.createElement('section');
    block.id = 'region-settings';
    block.innerHTML = `
      <h2>Вибір за кольором</h2>
      <label>Допуск кольору <output></output>
        <input type="range" min="0" max="150" step="1" aria-label="Допуск кольору">
      </label>
      <label><input id="region-clean" type="checkbox"> Заповнити отвори в 1 піксель</label>
      <p id="region-status" role="status">Виберіть точку на карті. Більший допуск охоплює більше відтінків.</p>
      <button id="region-add" class="primary" disabled>Додати зону</button>
      <button id="region-cancel" disabled>Скасувати</button>`;
    panel.prepend(block);
    const range = block.querySelector('input');
    const output = block.querySelector('output');
    range.value = output.value = state.tolerance;
    range.oninput = () => {
      state.tolerance = Number(range.value);
      output.value = range.value;
    };
    range.onchange = () => { if (state.draft) preview(state); };
    const clean = block.querySelector('#region-clean');
    clean.checked = !!state.cleanSpecks;
    clean.onchange = () => {
      state.cleanSpecks = clean.checked;
      if (state.draft) preview(state);
    };
    block.querySelector('#region-add').onclick = () => accept(state);
    block.querySelector('#region-cancel').onclick = () => cancel(state);
    if (state.draft) preview(state);
  }

  CE.regionTool = { pick, controls, cancel, pixels };
})(globalThis.CamioEditor);
