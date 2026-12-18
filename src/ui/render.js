;(function (global) {
  'use strict';

  const geometry = global.CamioEditor.geometry;

  function drawPolygon(ctx, polygon, { stroke, fill, rings = [] }) {
    if (polygon.length === 0) return;

    ctx.beginPath();
    for (const path of [polygon, ...rings]) {
      ctx.moveTo(path[0][0], path[0][1]);
      for (const [x, y] of path.slice(1)) ctx.lineTo(x, y);
      ctx.closePath();
    }

    if (fill) { ctx.fillStyle = fill; ctx.fill('evenodd'); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1.5 / ctx.getTransform().a; ctx.stroke(); }
  }

  function rgba(color, alpha) {
    return `rgba(${color[0]},${color[1]},${color[2]},${alpha})`;
  }

  function draw(ctx, state) {
    const { canvas } = ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    if (!state.image) return;

    const { scale, offsetX, offsetY } = state.view;
    ctx.setTransform(scale, 0, 0, scale, offsetX, offsetY);
    ctx.drawImage(state.guide || state.image, 0, 0);

    for (const original of state.project.zones) {
      const zone = state.draft?.edit === original
        ? { ...original, polygon: state.draft.paths[0], rings: state.draft.paths.slice(1) } : original;
      const selected = zone.id === state.selectedZoneId;
      drawPolygon(ctx, zone.polygon, {
        rings: zone.rings,
        fill: rgba(zone.color, state.opacity),
        stroke: selected ? '#18181b' : rgba(zone.color, 0.9),
      });

      if (zone.label) drawLabel(ctx, zone, scale);
    }

    if (state.mode === 'edit') global.CamioEditor.contours.draw(ctx, state);
    if (state.mode === 'graph') drawGraph(ctx, state.project.graph, state.selectedNodeId, scale);

    if (state.draft?.region) {
      const { polygon, rings } = state.draft.region;
      drawPolygon(ctx, polygon, { rings, fill: '#00baa756', stroke: '#fff' });
      ctx.setLineDash([6 / scale, 4 / scale]);
      drawPolygon(ctx, polygon, { rings, stroke: '#003b39' });
      ctx.setLineDash([]);
    }
    if (state.mode === 'ai') global.CamioEditor.reviewTool.draw(ctx, state, scale);
    const area = state.mode === 'ai' && state.ai?.task !== 'texts' && state.ai?.area;
    if (area) {
      const [x0, y0, x1, y1] = area;
      ctx.lineWidth = 2 / scale;
      ctx.setLineDash([8 / scale, 5 / scale]);
      ctx.strokeStyle = '#0069c9';
      ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
      ctx.setLineDash([]);
    }
    if (state.draft && state.draft.polygon) {
      drawPolygon(ctx, state.draft.polygon, { stroke: '#18181b' });
    }
    if (state.draft && state.draft.line) {
      const [[x1, y1], [x2, y2]] = state.draft.line;
      ctx.strokeStyle = '#16a34a';
      ctx.lineWidth = 2 / scale;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
  }

  function drawLabel(ctx, zone, scale) {
    const [cx, cy] = geometry.zoneAnchor(zone);
    const { minX, maxX, minY, maxY } = geometry.bounds(zone.polygon);
    const width = Math.max(1, maxX - minX - 8 / scale);
    const height = maxY - minY;
    const step = 19 / scale;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#18181b';
    ctx.font = '600 ' + (16 / scale) + 'px system-ui, sans-serif';
    const lines = [''];
    for (const word of zone.label.trim().split(/\s+/)) {
      const i = lines.length - 1;
      const next = (lines[i] + ' ' + word).trim();
      if (lines[i] && ctx.measureText(next).width > width && (i + 2) * step <= height) {
        lines.push(word);
      } else {
        lines[i] = next;
      }
    }
    lines.forEach((line, i) => {
      ctx.fillText(line, cx, cy + (i - (lines.length - 1) / 2) * step, width);
    });
  }

  function drawGraph(ctx, graph, selectedNodeId, scale) {
    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 2 / scale;
    for (const [a, b] of graph.edges) {
      const from = graph.nodes.find((n) => n.id === a);
      const to = graph.nodes.find((n) => n.id === b);
      if (!from || !to) continue;
      ctx.beginPath();
      ctx.moveTo(from.xy[0], from.xy[1]);
      ctx.lineTo(to.xy[0], to.xy[1]);
      ctx.stroke();
    }

    for (const node of graph.nodes) {
      const isOrigin = node.id === graph.origin;
      ctx.beginPath();
      ctx.arc(node.xy[0], node.xy[1], (isOrigin ? 7 : 4) / scale, 0, Math.PI * 2);
      ctx.fillStyle = isOrigin ? '#dc2626' : (node.zone ? '#2563eb' : '#71717a');
      ctx.fill();
      if (node.id === selectedNodeId) {
        ctx.strokeStyle = '#18181b';
        ctx.lineWidth = 2 / scale;
        ctx.stroke();
      }
    }
  }

  (global.CamioEditor = global.CamioEditor || {}).render = { draw };
})(globalThis);
