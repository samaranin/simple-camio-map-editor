;(function (CE) {
  'use strict';

  const review = CE.review;
  const current = ai => ai?.data?.suggestions[ai.index];
  const zoneOf = ({ polygon, rings }) => rings.length ? { polygon, rings } : { polygon };
  const marks = { pending: '○', accepted: '✓', rejected: '✕' };
  const sources = { ai: 'Контур від AI.', color: 'Контур за кольором.', hand: 'Контур виправлено вручну.' };

  // Every change is one undo step. The panel is built again, so return the
  // keyboard focus and the scroll position to where the person was.
  function commit(state, change) {
    if (change) state.ai.data = review.update(state.ai.data, state.ai.index, change);
    const id = document.activeElement?.id;
    const side = document.getElementById('side'), top = side.scrollTop;
    CE.app.notify();
    CE.app.redraw();
    if (id?.startsWith('ai-')) {
      const same = document.getElementById(id);
      const target = same && !same.disabled && same.offsetParent ? same
        : ['ai-next', 'ai-accept', 'ai-list'].map(i => document.getElementById(i)).find(e => e?.offsetParent && !e.disabled);
      target?.focus({ preventScroll: true });
    }
    side.scrollTop = top;
  }

  function controls(state, host) {
    const ai = state.ai, items = ai.data?.suggestions || [];
    host.hidden = !items.length || ai.step !== 'response' || ai.task === 'texts';
    state.draft = state.selectedZoneId = null;
    if (host.hidden) return;
    ai.index = Math.min(ai.index, items.length - 1);
    host.innerHTML = `
      <h2>Перевірка пропозицій</h2>
      <p id="ai-count"></p>
      <label>Пропозиції<select id="ai-list" size="6"></select></label>
      <label>Назва<input id="ai-label" maxlength="160"></label>
      <label>Детальний опис<textarea id="ai-text" rows="2" maxlength="2000"></textarea></label>
      <div id="ai-edit">
        <label>Допуск кольору <output></output><input type="range" min="0" max="150" id="ai-range"></label>
        <button id="ai-outline">Контур за кольором</button>
        <button id="ai-draw">Обвести вручну</button>
        <button id="ai-contour">Контур від AI</button>
        <button id="ai-seed">Змінити точку</button>
      </div>
      <p id="ai-result" role="status"></p>
      <button id="ai-accept" class="primary">Підтвердити зону</button>
      <button id="ai-next" class="primary">Наступна на перевірці</button>
      <button id="ai-reject"></button>
      <button id="ai-save">Зберегти чернетку JSON</button>`;
    const get = id => host.querySelector('#ai-' + id);
    const list = get('list'), label = get('label'), text = get('text');
    const caption = (item, i) => marks[review.statusOf(item)] + ' ' + (i + 1) + '. ' + (item.label || 'Без назви') + ' — ' + review.names[review.statusOf(item)].toLowerCase();
    items.forEach((item, i) => list.add(new Option(caption(item, i), i)));
    list.selectedIndex = ai.index;
    const count = status => items.filter(item => review.statusOf(item) === status).length;
    get('count').textContent = Object.entries(review.names).map(([key, name]) => marks[key] + ' ' + name + ' — ' + count(key)).join(' · ');

    function verdict() {
      const item = current(ai), status = review.statusOf(item);
      if (status === 'accepted') return 'Зону створено. Змінюйте її в «Підписах» і «Контурах».';
      if (status === 'rejected') return 'Пропозицію відхилено.';
      const { blocked, warning } = review.check(state.project, ai.data, ai.index);
      get('accept').disabled = !!blocked || !!ai.tool;
      if (ai.tool === 'draw') return 'Клацайте по контуру на карті. Enter або перша точка — замкнути, Esc — скасувати.';
      if (ai.tool === 'seed') return 'Натисніть на карті нову точку. Esc — скасувати.';
      if (ai.error) return ai.error;
      if (blocked) return blocked;
      const shape = review.outline(item, state.project.image);
      const { width, height } = state.project.image;
      return sources[shape.source] + (review.area(zoneOf(shape)) > 0.75 * width * height
        ? ' Він займає понад 75% карти. Перевірте фон.' : ' Перевірте його на карті.') + (warning ? ' ' + warning : '');
    }

    function show() {
      const item = current(ai), status = review.statusOf(item), open = status === 'pending';
      const shape = review.outline(item, state.project.image);
      state.draft = shape && status !== 'accepted' && ai.tool !== 'draw'
        ? { region: { polygon: shape.polygon, rings: shape.rings } } : null;
      state.selectedZoneId = item.zoneId || null;
      label.value = item.label;
      text.value = item.description;
      label.disabled = text.disabled = !open;
      get('edit').hidden = get('accept').hidden = !open;
      get('contour').hidden = !item.region || !(item.contour || item.line);
      // Keep this button in place: the second click of a double-click lands here.
      get('next').hidden = open;
      get('next').disabled = !count('pending');
      get('next').textContent = count('pending') ? 'Наступна на перевірці' : 'Усе перевірено';
      get('reject').hidden = status === 'accepted';
      get('reject').textContent = open ? 'Відхилити' : 'Повернути на перевірку';
      for (const tool of ['draw', 'seed']) get(tool).setAttribute('aria-pressed', ai.tool === tool);
      get('result').textContent = verdict();
      CE.app.redraw();
    }

    function select(index) {
      ai.index = list.selectedIndex = index;
      ai.tool = ai.error = null;
      show();
    }
    list.onchange = () => select(list.selectedIndex);
    for (const [field, key] of [[label, 'label'], [text, 'description']]) {
      field.oninput = () => {
        // Typing is one undo step and must not rebuild the field.
        ai.data = review.update(ai.data, ai.index, { [key]: field.value });
        CE.app.record(field);
        list.options[ai.index].text = caption(current(ai), ai.index);
        get('result').textContent = verdict();
      };
    }
    const range = get('range'), output = host.querySelector('output');
    range.value = output.value = ai.tolerance;
    range.oninput = () => { ai.tolerance = Number(range.value); output.value = range.value; };

    function change(value) {
      ai.tool = ai.error = null;
      commit(state, value);
    }
    get('outline').onclick = () => {
      try {
        // Zones accepted from AI can contain this one. Protect only the others.
        const others = state.project.zones.filter(zone => !ai.data.own.includes(zone.id));
        const point = CE.aiExchange.pixel(current(ai).seed, state.project.image);
        const { polygon, rings } = CE.region.select(CE.regionTool.pixels(state, others), ...point, ai.tolerance);
        change({ region: { polygon, rings, source: 'color' } });
      } catch (error) {
        ai.tool = null;
        ai.error = error.message;
        show();
      }
    };
    get('contour').onclick = () => change({ region: undefined });
    for (const tool of ['draw', 'seed']) {
      get(tool).onclick = () => {
        ai.tool = ai.tool === tool ? null : tool;
        ai.error = null;
        show();
      };
    }
    get('accept').onclick = () => {
      try {
        const result = review.accept(state.project, ai.data, ai.index);
        state.project.zones = result.zones;
        ai.data = result.data;
        change();
      } catch (error) {
        ai.error = error.message;
        show();
      }
    };
    get('next').onclick = () => {
      const after = items.findIndex((item, i) => i > ai.index && review.statusOf(item) === 'pending');
      select(after >= 0 ? after : items.findIndex(item => review.statusOf(item) === 'pending'));
      get('accept').disabled ? list.focus() : get('accept').focus({ preventScroll: true });
    };
    get('reject').onclick = () =>
      change({ status: review.statusOf(current(ai)) === 'rejected' ? 'pending' : 'rejected' });
    get('save').onclick = () => {
      try {
        const { reply, skipped } = review.draft(ai.data, state.project.image);
        CE.exporter.download(new Blob([JSON.stringify(reply, null, 2)], { type: 'application/json' }),
          'suggestions-' + ai.id + '.json');
        if (skipped) get('result').textContent = 'Чернетку збережено без складних контурів. Їх треба побудувати заново — ' + skipped + '.';
      } catch (error) {
        get('result').textContent = error.message;
      }
    };
    show();
  }

  // The text review owns the panel and the selection while it is open.
  const active = state => state.mode === 'ai' && state.ai?.step === 'response' && state.ai.task !== 'texts'
    && !!current(state.ai);
  const drawing = state => active(state) && state.ai.tool === 'draw';

  // The smallest outline under the pointer, so a table wins over its room.
  function pick(state, point) {
    const { ai, project } = state;
    let best = -1, size = Infinity;
    ai.data.suggestions.forEach((item, i) => {
      const shape = review.outline(item, project.image);
      if (!shape || review.statusOf(item) === 'rejected' || !CE.geometry.pointInZone(point, shape)) return;
      const value = review.area(shape);
      if (value < size) { best = i; size = value; }
    });
    if (best >= 0) ai.index = best;
    ai.tool = ai.error = null;
    commit(state);
  }

  function down(state, point) {
    if (!active(state)) return;
    const { ai, project: { image } } = state, item = current(ai);
    if (ai.tool === 'seed') {
      const [x, y] = point;
      if (x < 0 || y < 0 || x > image.width || y > image.height) return;
      ai.tool = ai.error = null;
      commit(state, { seed: [x / image.width, y / image.height] });
      return;
    }
    const shape = review.statusOf(item) === 'pending' && review.outline(item, image);
    if (shape) {
      const edit = zoneOf(shape), grabbed = CE.contours.grab(edit, point, state.view.scale);
      if (grabbed.vertex >= 0 || CE.geometry.pointInZone(point, edit)) {
        state.draft = { edit, ...grabbed, point, region: { polygon: shape.polygon, rings: shape.rings } };
        return;
      }
    }
    pick(state, point);
  }

  function up(state, point) {
    const { draft } = state;
    if (Math.hypot(point[0] - draft.point[0], point[1] - draft.point[1]) * state.view.scale <= 2) {
      pick(state, point);
      return;
    }
    CE.contours.preview(state, point);
    state.ai.error = null;
    commit(state, { region: { ...draft.region, source: 'hand' } });
  }

  function drawn(state, polygon) {
    state.ai.tool = state.ai.error = null;
    commit(state, { region: { polygon, rings: [], source: 'hand' } });
  }

  function cancel(state) {
    if (state.ai) state.ai.tool = state.ai.error = null;
  }

  function draw(ctx, state, scale) {
    if (!active(state)) return;
    const { ai, project: { image } } = state;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '600 ' + 12 / scale + 'px system-ui, sans-serif';
    ai.data.suggestions.forEach((item, i) => {
      if (i === ai.index || review.statusOf(item) !== 'pending') return;
      const shape = review.outline(item, image);
      ctx.strokeStyle = '#7234ad';
      ctx.lineWidth = 1.5 / scale;
      if (shape) {
        ctx.setLineDash(shape.problem ? [2 / scale, 4 / scale] : []);
        ctx.beginPath();
        for (const path of [shape.polygon, ...shape.rings]) {
          path.forEach(([x, y], j) => j ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
          ctx.closePath();
        }
        ctx.stroke();
        ctx.setLineDash([]);
      }
      const [x, y] = item.seed;
      ctx.strokeStyle = 'white';
      ctx.lineWidth = 3 / scale;
      ctx.strokeText(i + 1, x * image.width, y * image.height);
      ctx.fillStyle = '#4d1f7a';
      ctx.fillText(i + 1, x * image.width, y * image.height);
    });

    const item = current(ai);
    if (review.statusOf(item) !== 'accepted') {
      const { region } = state.draft || {};
      const paths = region ? [region.polygon, ...region.rings] : [];
      if (review.statusOf(item) === 'pending' && paths.flat().length <= 200) CE.contours.handles(ctx, paths, scale);
      const [x, y] = CE.aiExchange.pixel(item.seed, image);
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
    }
    ctx.restore();
  }

  CE.reviewTool = { controls, down, up, drawing, drawn, cancel, draw };
})(globalThis.CamioEditor);
