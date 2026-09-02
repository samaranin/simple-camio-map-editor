;(function (global) {
  'use strict';

  const CE = global.CamioEditor;
  const CLOSE_RADIUS_PX = 8;

  function attach({ state, canvasPoint, notify, redraw }) {
    const canvas = document.getElementById('canvas');

    function finishPolygon() {
      const polygon = state.draft && state.draft.polygon;
      if (!polygon || polygon.length < 3) { state.draft = null; redraw(); return; }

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
      const point = canvasPoint(event);

      if (state.mode === 'zones') {
        if (event.shiftKey) {
          state.draft = { rectStart: point, polygon: [point, point, point, point] };
          return;
        }
        const polygon = (state.draft && state.draft.polygon) || [];
        const first = polygon[0];
        if (first) {
          const dx = point[0] - first[0];
          const dy = point[1] - first[1];
          if (Math.sqrt(dx * dx + dy * dy) < CLOSE_RADIUS_PX) { finishPolygon(); return; }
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
          return Math.sqrt(dx * dx + dy * dy) < 10;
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
      if (!state.draft) return;

      if (state.draft.lineStart) {
        state.draft.line = [state.draft.lineStart, canvasPoint(event)];
        redraw();
        return;
      }

      if (state.draft.rectStart) {
        const [x0, y0] = state.draft.rectStart;
        const [x1, y1] = canvasPoint(event);
        state.draft.polygon = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
        redraw();
      }
    });

    canvas.addEventListener('pointerup', () => {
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

      if (event.key === 'Escape') { state.draft = null; redraw(); }
      if (event.key === 'Enter' && state.mode === 'zones') finishPolygon();
      if (event.key === 'Backspace' && state.draft && state.draft.polygon) {
        event.preventDefault();
        state.draft.polygon = state.draft.polygon.slice(0, -1);
        redraw();
      }

      if (state.mode === 'graph' && state.selectedNodeId) {
        const graph = state.project.graph;

        if (event.key === 'o' || event.key === 'O') {
          graph.origin = state.selectedNodeId;
          notify();
          redraw();
        }

        if (event.key === 'Delete') {
          // graph.js owns this cleanup, shared with the zone-delete button in
          // panel.js: node, every edge touching it, and the origin if it named
          // it. One function so the two paths cannot drift apart.
          CE.graph.removeNode(graph, state.selectedNodeId);
          state.selectedNodeId = null;
          notify();
          redraw();
        }
      }
    });
  }

  (global.CamioEditor = global.CamioEditor || {}).modes = { attach };
})(globalThis);
