;(function (global) {
  'use strict';

  // Follow pixel boundaries clockwise. At a diagonal contact turn right,
  // keeping the two islands separate. Only collapse collinear grid points.
  function trace(edges, stride, budget) {
    const steps = [1, stride, -1, -stride];
    const rings = [];
    let vertices = 0;
    const cursor = edges.values();
    while (edges.size) {
      const first = cursor.next().value;
      const start = first >>> 2;
      let point = start, dir = first & 3;
      const ring = [];
      do {
        edges.delete(point * 4 + dir);
        point += steps[dir];
        const turn = (dir + 1) & 3;
        const next = point === start ? (first & 3) : edges.has(point * 4 + turn) ? turn
          : edges.has(point * 4 + dir) ? dir : (dir + 3) & 3;
        if (next !== dir) ring.push([point % stride, Math.floor(point / stride)]);
        dir = next;
        if (point !== start && !edges.has(point * 4 + dir)) throw new Error('Незамкнений контур.');
      } while (point !== start);
      vertices += ring.length;
      budget.remaining -= ring.length;
      if (vertices > 4000 || budget.remaining < 0) throw new Error('Забагато вершин. Спростіть маску.');
      rings.push(ring);
    }
    if (!rings.length) throw new Error('Колір однієї із зон відсутній на масці.');
    return rings;
  }

  function extract({ data, width, height }, colors) {
    const palette = new Map();
    const edges = colors.map(([r, g, b], i) => {
      const code = (r << 16) | (g << 8) | b;
      if (!code || code === 0xffffff || palette.has(code)) {
        throw new Error('Кольори зон мають бути унікальні. Білий та чорний зарезервовано.');
      }
      palette.set(code, i + 1);
      return new Set();
    });
    const cells = new Uint16Array(width * height);
    const streak = new Uint8Array(width);
    for (let y = 0; y < height; y++) {
      let run = 0;
      for (let x = 0; x < width; x++) {
        const p = y * width + x, i = 4 * p;
        if (data[i + 3] !== 255) throw new Error('Маска зон має бути непрозорою.');
        const color = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
        const id = palette.get(color);
        cells[p] = id || 0;
        // Match simple_camio: discard black outlines and thin blended edges.
        run = !id && color && color !== 0xffffff ? run + 1 : 0;
        streak[x] = run >= 5 ? streak[x] + 1 : 0;
        if (streak[x] >= 5) throw new Error('Маска містить невідомі кольори.');
      }
    }
    return outlines(cells, width, edges);
  }

  function outlines(cells, width, edges) {
    let count = 0;
    const stride = width + 1;
    for (let p = 0; p < cells.length; p++) {
      const id = cells[p];
      if (!id) continue;
      const x = p % width, v = p + Math.floor(p / width);
      const set = edges[id - 1], before = set.size;
      if (cells[p - width] !== id) set.add(v * 4);
      if (x === width - 1 || cells[p + 1] !== id) set.add((v + 1) * 4 + 1);
      if (cells[p + width] !== id) set.add((v + stride + 1) * 4 + 2);
      if (!x || cells[p - 1] !== id) set.add((v + stride) * 4 + 3);
      count += set.size - before;
      if (count > 1000000) throw new Error('Маска надто складна для редагування.');
    }
    const budget = { remaining: 50000 };
    return edges.map(set => trace(set, stride, budget));
  }

  function binary(cells, width) {
    return outlines(cells, width, [new Set()])[0];
  }

  if (typeof module === 'object' && module.exports) module.exports = { extract, binary };
  else global.CamioEditor.maskContours = { extract, binary };
})(globalThis);
