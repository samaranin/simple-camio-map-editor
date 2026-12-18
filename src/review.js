;(function (global) {
  'use strict';

  const load = (path, name) => typeof require === 'function' ? require(path) : global.CamioEditor[name];
  const geometry = load('./geometry.js', 'geometry');
  const palette = load('./palette.js', 'palette');
  const projects = load('./project.js', 'project');
  const exchange = load('./ai-exchange.js', 'aiExchange');

  // A zone with less than a tenth of its area in sight is a duplicate or a
  // mistake. It would be nearly silent under a finger.
  const COVERED = 0.9;
  const names = { pending: 'На перевірці', accepted: 'Підтверджено', rejected: 'Відхилено' };
  const statusOf = item => item.status || 'pending';

  // Review data is never mutated. The undo history keeps references to it and
  // compares them by identity, so every change has to produce a new object.
  // A touched suggestion survives a later run on its area.
  function update(data, index, change) {
    const suggestions = data.suggestions.slice();
    suggestions[index] = { ...suggestions[index], ...change, touched: true };
    return { ...data, suggestions };
  }

  // Zones accepted from an earlier reply still take part in the size order.
  const start = (reply, previous) => ({ ...reply, own: previous?.own || [] });

  /**
   * Add a reply for one area, already in whole-map coordinates. It replaces
   * the pending suggestions inside the area that nobody has changed.
   */
  function merge(data, reply, [x0, y0, x1, y1], { width, height }) {
    const inside = ([x, y]) => x >= x0 / width && x <= x1 / width && y >= y0 / height && y <= y1 / height;
    // Every decision goes through update, so touched covers it too.
    const kept = (data?.suggestions || []).filter(item => item.touched || !inside(item.seed));
    const suggestions = kept.concat(reply.suggestions);
    if (suggestions.length > exchange.maxSuggestions) {
      throw new Error('У чернетці буде понад ' + exchange.maxSuggestions + ' пропозицій. Виберіть меншу область.');
    }
    return { ...start(reply, data), suggestions };
  }

  // Follow deleted zones before their ID and color can go to another zone.
  function sync(data, zones) {
    if (!data) return data;
    const ids = new Set(zones.map(z => z.id));
    if (data.own.every(id => ids.has(id))) return data;
    return {
      ...data,
      own: data.own.filter(id => ids.has(id)),
      suggestions: data.suggestions.map(item => item.zoneId && !ids.has(item.zoneId)
        ? { ...item, status: 'pending', zoneId: undefined } : item),
    };
  }

  function problem({ polygon, rings }) {
    if (![polygon, ...rings].every(geometry.isSimple)) return 'Контур перетинає себе.';
    if (polygon.length < 3 || geometry.area(polygon) < 9) return 'Контур замалий.';
    return '';
  }

  // A person's contour wins over the one from the reply.
  const cache = new WeakMap();
  function outline(item, image) {
    if (cache.has(item)) return cache.get(item);
    const shape = item.region ? { ...item.region, problem: problem(item.region) } : exchange.shape(item, image);
    const result = shape && { rings: [], source: 'ai', ...shape };
    cache.set(item, result);
    return result;
  }

  const pathsOf = zone => [zone.polygon, ...(zone.rings || [])];
  // Traced holes wind against their outline, so signed areas subtract them.
  const area = zone => Math.abs(pathsOf(zone).reduce((sum, path) => sum + geometry.signedArea(path), 0));

  // Measure how much of a zone lies under others. Work along scanlines: a
  // full raster takes seconds on a large map and this runs on every click.
  function coverage(zone, others) {
    const box = geometry.bounds(pathsOf(zone).flat());
    const near = others.filter(other => {
      const b = geometry.bounds(pathsOf(other).flat());
      return b.minX < box.maxX && b.maxX > box.minX && b.minY < box.maxY && b.maxY > box.minY;
    });
    const rows = Math.max(1, Math.min(256, Math.ceil(box.maxY - box.minY)));
    let total = 0, hidden = 0;
    const by = new Map();
    const shared = (a, b, [x0, x1]) => Math.max(0, Math.min(b, x1) - Math.max(a, x0));
    for (let row = 0; row < rows; row++) {
      const y = box.minY + (row + 0.5) * (box.maxY - box.minY) / rows;
      const spans = path => {
        const cuts = geometry.crossings(path, y), result = [];
        for (let i = 0; i + 1 < cuts.length; i += 2) result.push([cuts[i], cuts[i + 1]]);
        return result;
      };
      const covers = near.map(other => [other, spans(pathsOf(other))]);
      const merged = [];
      for (const span of covers.flatMap(([, list]) => list).sort((a, b) => a[0] - b[0])) {
        const last = merged[merged.length - 1];
        if (last && span[0] <= last[1]) last[1] = Math.max(last[1], span[1]);
        else merged.push([...span]);
      }
      for (const [a, b] of spans(pathsOf(zone))) {
        total += b - a;
        for (const span of merged) hidden += shared(a, b, span);
        for (const [other, list] of covers) {
          const length = list.reduce((sum, span) => sum + shared(a, b, span), 0);
          if (length) by.set(other, (by.get(other) || 0) + length);
        }
      }
    }
    return { share: total ? hidden / total : 0, by: [...by].sort((a, b) => b[1] - a[1]).map(([other]) => other) };
  }

  // The rasterizer paints later zones on top. AI zones stay at the start of
  // the list, large to small, so every other zone keeps all of its pixels.
  function place(zones, own, zone) {
    const size = area(zone);
    let index = 0;
    while (index < zones.length && own.includes(zones[index].id) && area(zones[index]) >= size) index++;
    return index;
  }

  const title = zone => '«' + (zone.label || zone.id) + '»';
  const list = zones => zones.slice(0, 3).map(title).join(', ') + (zones.length > 3 ? ' та інші' : '');

  /** Say what stops an acceptance (blocked) and what to look at (warning). */
  function check(project, data, index) {
    const item = data.suggestions[index], shape = outline(item, project.image);
    if (!item.label.trim()) return { blocked: 'Введіть назву зони.', warning: '' };
    if (!shape) return { blocked: 'Додайте контур: за кольором або вручну.', warning: '' };
    if (shape.problem) return { blocked: shape.problem + ' Виправте його або додайте інший.', warning: '' };
    const { zones } = project, at = place(zones, data.own, shape);
    const top = coverage(shape, zones.slice(at));
    if (top.share > COVERED) return { blocked: 'Це місце вже займає ' + list(top.by)
      + '. Якщо нова зона має лежати зверху, обведіть її в «Зонах».', warning: '' };
    for (let i = 0; i < at; i++) {
      const above = zones.slice(i + 1);
      if (coverage(zones[i], [shape]).share && coverage(zones[i], [shape, ...above]).share > COVERED
          && coverage(zones[i], above).share <= COVERED) {
        return { blocked: 'Контур майже повністю закриє ' + title(zones[i]) + '.', warning: '' };
      }
    }
    const percent = Math.round(top.share * 100);
    return { blocked: '', warning: percent ? 'Поверх цієї зони лежить ' + list(top.by) + ', разом ' + percent + '% площі.' : '' };
  }

  /** Create the zone. Returns new zones and review data, changes neither input. */
  function accept(project, data, index) {
    const item = data.suggestions[index];
    if (statusOf(item) !== 'pending') throw new Error('Рішення вже прийнято.');
    const { blocked } = check(project, data, index);
    if (blocked) throw new Error(blocked);
    const { polygon, rings } = outline(item, project.image);
    let color;
    try { color = palette.allocate(project.zones.map(z => z.color)); }
    catch { throw new Error('Немає вільних кольорів для нової зони.'); }
    const zone = { id: projects.nextZoneId(project.zones), label: item.label.trim(), color, polygon };
    if (rings.length) zone.rings = rings;
    if (item.description.trim()) zone.description = item.description.trim();
    const zones = project.zones.slice();
    zones.splice(place(zones, data.own, zone), 0, zone);
    const next = update(data, index, { status: 'accepted', zoneId: zone.id });
    return { zones, data: { ...next, own: [...data.own, zone.id] } };
  }

  // Only corrections that the exchange format can hold. Decisions stay out, and
  // so do contours with holes or more than 200 points.
  function draft(data, { width, height }) {
    let skipped = 0;
    const suggestions = data.suggestions.map((item, i) => {
      if (!item.label.trim()) throw new Error('Пропозиція №' + (i + 1) + ' не має назви.');
      const result = { label: item.label.trim(), description: item.description.trim(), seed: item.seed };
      const { region } = item;
      if (region && !region.rings.length && region.polygon.length >= 3 && region.polygon.length <= 200) {
        return { ...result, contour: region.polygon.map(([x, y]) => [x / width, y / height]) };
      }
      if (region) skipped++;
      if (item.contour) return { ...result, contour: item.contour };
      return item.line ? { ...result, line: item.line, width: item.width } : result;
    });
    return { skipped, reply: { version: 2, imageId: data.imageId, suggestions } };
  }

  const api = { names, statusOf, start, update, merge, sync, outline, area, coverage, place, check, accept, draft };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else global.CamioEditor.review = api;
})(globalThis);
