;(function (global) {
  'use strict';

  // Corners clockwise in image coordinates, measured from pixel edges.
  function plan(points, limit = 2048) {
    const [a, b, c, d] = points;
    const distance = (p, q) => Math.hypot(q[0] - p[0], q[1] - p[1]);
    for (let i = 0; i < 4; i++) {
      const p = points[i], q = points[(i + 1) % 4], r = points[(i + 2) % 4];
      const cross = (q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0]);
      if (!(cross > 4 * distance(p, r)) || distance(p, q) < 12) {
        throw new Error('Розсуньте кути. Сторони рамки не мають перетинатися.');
      }
    }
    const w = Math.max(distance(a, b), distance(d, c));
    const h = Math.max(distance(a, d), distance(b, c));
    const scale = Math.min(1, limit / Math.max(w, h));

    // Inverse homography: unit square to source quadrilateral.
    const dx = b[0] - c[0], dy = b[1] - c[1];
    const ex = d[0] - c[0], ey = d[1] - c[1];
    const sx = a[0] - b[0] + c[0] - d[0], sy = a[1] - b[1] + c[1] - d[1];
    const det = dx * ey - dy * ex;
    const g = (sx * ey - sy * ex) / det, k = (dx * sy - dy * sx) / det;
    return {
      width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)),
      matrix: [b[0] * (1 + g) - a[0], d[0] * (1 + k) - a[0], a[0],
        b[1] * (1 + g) - a[1], d[1] * (1 + k) - a[1], a[1], g, k],
    };
  }

  function warp(source, { width, height, matrix }) {
    const { data, width: w, height: h } = source;
    const [a,b,c,d,e,f,g,k] = matrix;
    const out = new Uint8ClampedArray(width * height * 4);
    let pos = 0;
    for (let row = 0; row < height; row++) {
      const v = (row + 0.5) / height;
      for (let col = 0; col < width; col++) {
        const u = (col + 0.5) / width, z = g * u + k * v + 1;
        const x = Math.max(0, Math.min(w - 1, (a * u + b * v + c) / z - 0.5));
        const y = Math.max(0, Math.min(h - 1, (d * u + e * v + f) / z - 0.5));
        const i = Math.floor(x), j = Math.floor(y), tx = x - i, ty = y - j;
        const left = (j * w + i) * 4, right = i + 1 < w ? left + 4 : left;
        const down = j + 1 < h ? w * 4 : 0;
        for (let channel = 0; channel < 3; channel++) {
          const l = left + channel, r = right + channel;
          out[pos++] = (1 - ty) * ((1 - tx) * data[l] + tx * data[r])
            + ty * ((1 - tx) * data[l + down] + tx * data[r + down]);
        }
        out[pos++] = 255;
      }
    }
    return out;
  }

  if (typeof module === 'object' && module.exports) module.exports = { plan, warp };
  else global.CamioEditor.perspective = { plan, warp };
})(globalThis);
