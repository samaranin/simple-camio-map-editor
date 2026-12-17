;(function (CE) {
  'use strict';

  const selected = state => state.project.zones.find(z => z.id === state.selectedZoneId);
  const clamp = (n, min, max) => Math.max(min, Math.min(n, max));

  function start(state, point) {
    const zone = selected(state);
    const vertex = zone ? zone.polygon.findIndex(([x, y]) =>
      Math.hypot(x - point[0], y - point[1]) * state.view.scale <= 10) : -1;
    const hit = vertex >= 0 ? zone : [...state.project.zones].reverse()
      .find(z => CE.geometry.pointInPolygon(point, z.polygon));
    state.selectedZoneId = hit?.id || null;
    state.draft = hit ? { edit: hit, vertex, point, preview: hit.polygon } : null;
    CE.app.notify();
    CE.app.redraw();
  }

  function translate(polygon, image, dx, dy) {
    const b = CE.geometry.bounds(polygon);
    dx = clamp(dx, -b.minX, image.width - b.maxX);
    dy = clamp(dy, -b.minY, image.height - b.maxY);
    return polygon.map(([x, y]) => [x + dx, y + dy]);
  }

  function preview(state, [x, y]) {
    const draft = state.draft;
    const { edit, vertex, point } = draft;
    const image = state.project.image;
    if (vertex < 0) {
      draft.preview = translate(edit.polygon, image, x - point[0], y - point[1]);
    } else {
      draft.preview = edit.polygon.slice();
      draft.preview[vertex] = [clamp(x, 0, image.width), clamp(y, 0, image.height)];
    }
  }

  function finish(state, point) {
    const draft = state.draft;
    const zone = draft.edit;
    const moved = Math.hypot(point[0] - draft.point[0], point[1] - draft.point[1]);
    if (moved * state.view.scale > 2) {
      preview(state, point);
      const polygon = draft.preview;
      const coincident = polygon.some(([x, y], i) => {
        const next = polygon[(i + 1) % polygon.length];
        return x === next[0] && y === next[1];
      });
      if (coincident || CE.geometry.area(polygon) < 1 || !CE.geometry.isSimple(polygon)) {
        window.alert('Контур перетинає себе або втратив площу. Залишено попередню форму.');
      } else {
        // Follow a seeded centroid, but preserve manually positioned waypoints.
        const node = state.project.graph.nodes.find(n => n.id === zone.id + '-node');
        const before = CE.geometry.centroid(zone.polygon).map(Math.round);
        if (node && before.every((v, i) => v === node.xy[i])) {
          node.xy = CE.geometry.centroid(polygon).map(Math.round);
        }
        zone.polygon = polygon;
      }
    }
    state.draft = null;
    CE.app.notify();
    CE.app.redraw();
  }

  function duplicate(state) {
    const original = selected(state);
    if (!original) return;
    const { zones, image } = state.project;
    const distance = 24 / state.view.scale;
    const b = CE.geometry.bounds(original.polygon);
    const polygon = translate(original.polygon, image,
      image.width - b.maxX >= b.minX ? distance : -distance,
      image.height - b.maxY >= b.minY ? distance : -distance);
    if (polygon.every(([x, y], i) => x === original.polygon[i][0] && y === original.polygon[i][1])) {
      window.alert('Немає місця для копії. Спочатку зменште контур.');
      return;
    }
    const copy = {
      id: CE.project.nextZoneId(zones), label: original.label,
      color: CE.palette.allocate(zones.map(z => z.color)), polygon,
    };
    zones.push(copy);
    state.selectedZoneId = copy.id;
    CE.app.notify();
    CE.app.redraw();
  }

  function controls(state, panel) {
    const block = document.createElement('div');
    block.innerHTML = '<h2>Контури</h2><label>Непрозорість заливки ' +
      '<input type="range" id="opacity" min="0" max="100"></label>' +
      '<button id="duplicate">Дублювати зону</button>';
    panel.prepend(block);
    const opacity = block.querySelector('#opacity');
    opacity.value = state.opacity * 100;
    opacity.oninput = () => {
      state.opacity = Number(opacity.value) / 100;
      CE.app.redraw();
    };
    const button = block.querySelector('#duplicate');
    button.disabled = !selected(state);
    button.onclick = () => duplicate(state);
  }

  function draw(ctx, state) {
    const polygon = state.draft?.preview || selected(state)?.polygon;
    if (!polygon) return;
    ctx.lineWidth = 2 / state.view.scale;
    ctx.strokeStyle = '#064c47';
    ctx.fillStyle = '#fff';
    for (const [x, y] of polygon) {
      ctx.beginPath();
      ctx.arc(x, y, 5 / state.view.scale, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }

  CE.contours = { controls, start, preview, finish, draw };
})(globalThis.CamioEditor);
