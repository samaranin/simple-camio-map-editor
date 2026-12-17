;(function (global) {
  'use strict';

  const CE = global.CamioEditor;
  const CLOSE_RADIUS_PX = 8;

  function nodeAction(state, action) {
    if (!state.selectedNodeId) return;
    const graph = state.project.graph;
    if (action === 'set-origin') {
      graph.origin = state.selectedNodeId;
    } else if (action === 'remove-node') {
      CE.graph.removeNode(graph, state.selectedNodeId);
      state.selectedNodeId = null;
    }
    CE.app.notify();
    CE.app.redraw();
  }

  function attach({ state, canvasPoint, notify, redraw }) {
    const canvas = document.getElementById('canvas');

    function finishPolygon() {
      const polygon = state.draft && state.draft.polygon;
      if (!polygon || polygon.length < 3) { state.draft = null; redraw(); return; }
      if (CE.reviewTool.drawing(state)) { CE.reviewTool.drawn(state, polygon); return; }

      const usedColors = state.project.zones.map((z) => z.color);
      const zone = {
        id: CE.project.nextZoneId(state.project.zones),
        label: '',
        color: CE.palette.allocate(usedColors),
        polygon,
      };
      state.project.zones.push(zone);
      state.selectedZoneId = zone.id;
      state.draft = null;
      notify();
      redraw();
    }

    canvas.addEventListener('pointerdown', (event) => {
      if (!state.project) return;
      if (event.button !== 0 || !event.isPrimary) return;
      const point = canvasPoint(event);
      if (state.mode === 'region') {
        CE.regionTool.pick(state, point);
        return;
      }
      if (state.mode === 'labels') {
        // Later zones are painted on top, matching raster export.
        const zones = state.project.zones;
        for (let i = zones.length - 1; i >= 0; i--) {
          if (!CE.geometry.pointInZone(point, zones[i])) continue;
          event.preventDefault();
          const input = document.querySelectorAll('#zone-list input')[i];
          input.focus({ preventScroll: true });
          input.select();
          input.scrollIntoView({ block: 'nearest' });
          break;
        }
        return;
      }
      canvas.setPointerCapture(event.pointerId);

      if (state.mode === 'edit') {
        CE.contours.start(state, point);
        return;
      }

      const drawing = state.mode === 'zones' || CE.reviewTool.drawing(state);
      if (state.mode === 'ai' && !drawing) {
        CE.reviewTool.down(state, point);
        return;
      }

      if (drawing) {
        const { width, height } = state.project.image;
        // Pointer coordinates can round just outside a fractional image edge.
        const tolerance = 1 / state.view.scale;
        if (point[0] < -tolerance || point[1] < -tolerance ||
            point[0] > width + tolerance || point[1] > height + tolerance) return;
        point[0] = Math.max(0, Math.min(width, point[0]));
        point[1] = Math.max(0, Math.min(height, point[1]));
        if (event.shiftKey) {
          state.draft = { rectStart: point, polygon: [point, point, point, point] };
          return;
        }
        const polygon = (state.draft && state.draft.polygon) || [];
        const first = polygon[0];
        if (first) {
          const dx = point[0] - first[0];
          const dy = point[1] - first[1];
          if (Math.hypot(dx, dy) * state.view.scale < CLOSE_RADIUS_PX) { finishPolygon(); return; }
        }
        state.draft = { polygon: polygon.concat([point]) };
        redraw();
      }

      if (state.mode === 'calibrate') {
        state.draft = { lineStart: point, line: [point, point] };
        redraw();
        return;
      }

      if (state.mode === 'graph') {
        const graph = state.project.graph;
        const hit = graph.nodes.find((node) => {
          const dx = node.xy[0] - point[0];
          const dy = node.xy[1] - point[1];
          return Math.hypot(dx, dy) * state.view.scale < 10;
        });

        if (hit) {
          if (state.selectedNodeId && state.selectedNodeId !== hit.id) {
            const pair = [state.selectedNodeId, hit.id];
            const exists = graph.edges.some(
              ([a, b]) => (a === pair[0] && b === pair[1]) || (a === pair[1] && b === pair[0]),
            );
            if (!exists) graph.edges.push(pair);
            state.selectedNodeId = null;
          } else {
            state.selectedNodeId = hit.id;
          }
        } else {
          const node = {
            id: CE.graph.nextWaypointId(graph.nodes),
            xy: [Math.round(point[0]), Math.round(point[1])],
          };
          graph.nodes.push(node);
          state.selectedNodeId = node.id;
        }

        notify();
        redraw();
        return;
      }
    });

    canvas.addEventListener('pointermove', (event) => {
      if (!event.isPrimary || !state.draft) return;

      if (state.draft.edit) {
        CE.contours.preview(state, canvasPoint(event));
        redraw();
        return;
      }
      if (state.draft.lineStart) {
        state.draft.line = [state.draft.lineStart, canvasPoint(event)];
        redraw();
        return;
      }

      if (state.draft.rectStart) {
        const [x0, y0] = state.draft.rectStart;
        const [x, y] = canvasPoint(event);
        const x1 = Math.max(0, Math.min(state.project.image.width, x));
        const y1 = Math.max(0, Math.min(state.project.image.height, y));
        state.draft.polygon = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
        redraw();
      }
    });

    canvas.addEventListener('pointercancel', () => {
      if (state.draft?.edit || state.draft?.rectStart || state.draft?.lineStart) {
        state.draft = null;
        if (state.mode === 'ai') notify();
        redraw();
      }
    });

    canvas.addEventListener('pointerup', (event) => {
      if (!event.isPrimary) return;
      if (state.draft?.edit) (state.mode === 'ai' ? CE.reviewTool.up : CE.contours.finish)(state, canvasPoint(event));
      if (state.draft && state.draft.rectStart) finishPolygon();

      if (state.draft && state.draft.lineStart) {
        const line = state.draft.line;
        state.draft = { line, awaitingLength: true };
        notify();
        redraw();
      }
    });

    window.addEventListener('keydown', (event) => {
      if (!state.project) return;

      if (state.mode === 'region' && state.draft && event.key === 'Escape') {
        CE.regionTool.cancel(state);
        return;
      }
      if (event.target.matches('input, textarea, select') || event.isComposing) return;
      if (event.key === 'Escape') { state.draft = null; CE.reviewTool.cancel(state); notify(); redraw(); }
      if (event.key === 'Enter' && (state.mode === 'zones' || (CE.reviewTool.drawing(state) && state.draft))) {
        event.preventDefault();
        finishPolygon();
      }
      if (event.key === 'Backspace' && state.draft && state.draft.polygon) {
        event.preventDefault();
        state.draft.polygon = state.draft.polygon.slice(0, -1);
        redraw();
      }

      if (state.mode === 'graph' && state.selectedNodeId) {
        if (event.key.toLowerCase() === 'o') nodeAction(state, 'set-origin');
        if (event.key === 'Delete') nodeAction(state, 'remove-node');
      }
    });
  }

  (global.CamioEditor = global.CamioEditor || {}).modes = { attach, nodeAction };
})(globalThis);
