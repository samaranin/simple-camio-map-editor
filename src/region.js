;(function (global) {
  'use strict';

  const contours = typeof require === 'function' ? require('./mask-contours.js') : global.CamioEditor.maskContours;
  const geometry = typeof require === 'function' ? require('./geometry.js') : global.CamioEditor.geometry;

  // Compare to the original seed, not the previous pixel: a gentle gradient
  // should not carry the selection across the whole image.
  function select({ width, height, data }, x, y, tolerance, clean = false) {
    if (x < 0 || y < 0 || x >= width || y >= height) throw new Error('Натисніть у межах карти.');
    const seed = y * width + x, start = seed * 4;
    if (!data[start + 3]) throw new Error('Виберіть непрозору ділянку поза наявними зонами.');
    const r = data[start], g = data[start + 1], b = data[start + 2];
    const cells = new Uint8Array(width * height);
    const queue = new Uint32Array(cells.length);
    let count = 0;
    function visit(p) {
      const i = p * 4;
      if (cells[p] || !data[i + 3] || Math.abs(data[i] - r) > tolerance ||
          Math.abs(data[i + 1] - g) > tolerance || Math.abs(data[i + 2] - b) > tolerance) return;
      cells[p] = 1;
      queue[count++] = p;
    }
    visit(seed);
    for (let head = 0; head < count; head++) {
      const p = queue[head], col = p % width;
      if (col > 0) visit(p - 1);
      if (col + 1 < width) visit(p + 1);
      if (p >= width) visit(p - width);
      if (p + width < cells.length) visit(p + width);
    }
    // Only isolated interior pinholes. Keep transparent and protected
    // pixels, borders, narrow walls and larger cutouts intact.
    if (clean) {
      for (let row = 1; row < height - 1; row++) {
        for (let col = 1; col < width - 1; col++) {
          const p = row * width + col;
          if (!cells[p] && data[4 * p + 3] && cells[p - 1] && cells[p + 1]
              && cells[p - width] && cells[p + width]) {
            cells[p] = 1;
            count++;
          }
        }
      }
    }
    if (count < 9) throw new Error('Замала область. Збільште допуск або виберіть іншу точку.');
    const [polygon, ...rings] = contours.binary(cells, width);
    if (![polygon, ...rings].every(geometry.isSimple)) {
      throw new Error('Контур перетинає себе. Змініть допуск або обведіть зону вручну.');
    }
    return { polygon, rings, count };
  }

  if (typeof module === 'object' && module.exports) module.exports = { select };
  else global.CamioEditor.region = { select };
})(globalThis);
