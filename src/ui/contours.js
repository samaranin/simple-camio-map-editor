;(function (CE) {
  'use strict';

  const selected = state => state.project.zones.find(z => z.id === state.selectedZoneId);
  const clamp = (n, min, max) => Math.max(min, Math.min(n, max));

  const pathsOf = zone => [zone.polygon, ...(zone.rings || [])];

  // The vertex under the pointer, or -1. Paths are a copy for the preview.
  function grab(zone, point, scale) {
    let vertex = -1, nearest = 10, ring = 0;
    pathsOf(zone).forEach((path, index) => {
      path.forEach(([x, y], i) => {
        const distance = Math.hypot(x - point[0], y - point[1]) * scale;
        if (distance <= nearest) {
          vertex = i;
          nearest = distance;
          ring = index;
        }
      });
    });
    return { vertex, ring, paths: pathsOf(zone) };
  }

  function start(state, point) {
    const zone = selected(state);
    const { vertex, ring } = zone ? grab(zone, point, state.view.scale) : { vertex: -1, ring: 0 };
    const hit = vertex >= 0 ? zone : [...state.project.zones].reverse()
      .find(z => CE.geometry.pointInZone(point, z));
    state.selectedZoneId = hit?.id || null;
    state.draft = hit ? { edit: hit, vertex, ring, point, paths: pathsOf(hit) } : null;
    CE.app.notify();
    CE.app.redraw();
  }

  function translate(zone, image, dx, dy) {
    const paths = pathsOf(zone);
    const b = CE.geometry.bounds(paths.flat());
    dx = clamp(dx, -b.minX, image.width - b.maxX);
    dy = clamp(dy, -b.minY, image.height - b.maxY);
    return paths.map(path => path.map(([x, y]) => [x + dx, y + dy]));
  }

  function preview(state, [x, y]) {
    const draft = state.draft;
    const { edit, vertex, ring, point } = draft;
    const image = state.project.image;
    if (vertex < 0) {
      draft.paths = translate(edit, image, x - point[0], y - point[1]);
    } else {
      draft.paths[ring] = pathsOf(edit)[ring].slice();
      draft.paths[ring][vertex] = [clamp(x, 0, image.width), clamp(y, 0, image.height)];
    }
    if (draft.region) draft.region = { polygon: draft.paths[0], rings: draft.paths.slice(1) };
  }

  function finish(state, point) {
    const draft = state.draft;
    const zone = draft.edit;
    const moved = Math.hypot(point[0] - draft.point[0], point[1] - draft.point[1]);
    if (moved * state.view.scale > 2) {
      preview(state, point);
      const polygon = draft.paths[draft.ring];
      const coincident = polygon.some(([x, y], i) => {
        const next = polygon[(i + 1) % polygon.length];
        return x === next[0] && y === next[1];
      });
      if (coincident || CE.geometry.area(polygon) < 1 || !CE.geometry.isSimple(polygon)) {
        window.alert('Контур перетинає себе або втратив площу. Залишено попередню форму.');
      } else {
        // Follow a seeded centroid, but preserve manually positioned waypoints.
        const node = state.project.graph.nodes.find(n => n.id === zone.id + '-node');
        const before = CE.geometry.zoneAnchor(zone).map(Math.round);
        if (node && before.every((v, i) => v === node.xy[i])) {
          node.xy = CE.geometry.zoneAnchor({ polygon: draft.paths[0], rings: draft.paths.slice(1) }).map(Math.round);
        }
        zone.polygon = draft.paths[0];
        if (zone.rings) zone.rings = draft.paths.slice(1);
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
    const b = CE.geometry.bounds(pathsOf(original).flat());
    const [polygon, ...rings] = translate(original, image,
      image.width - b.maxX >= b.minX ? distance : -distance,
      image.height - b.maxY >= b.minY ? distance : -distance);
    if (polygon.every(([x, y], i) => x === original.polygon[i][0] && y === original.polygon[i][1])) {
      window.alert('Немає місця для копії. Спочатку зменште контур.');
      return;
    }
    const copy = {
      ...original, id: CE.project.nextZoneId(zones),
      color: CE.palette.allocate(zones.map(z => z.color)), polygon,
    };
    if (rings.length) copy.rings = rings;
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
    const zone = selected(state);
    if (zone) handles(ctx, state.draft?.paths || pathsOf(zone), state.view.scale);
  }

  function handles(ctx, paths, scale) {
    ctx.lineWidth = 2 / scale;
    ctx.strokeStyle = '#064c47';
    ctx.fillStyle = '#fff';
    for (const [x, y] of paths.flat()) {
      ctx.beginPath();
      ctx.arc(x, y, 5 / scale, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }

  CE.contours = { controls, grab, start, preview, finish, draw, handles };
})(globalThis.CamioEditor);
