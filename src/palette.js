;(function (global) {
  'use strict';

  // Golden-angle hue stepping: consecutive zones land far apart on the colour
  // wheel, so a human proof-reading the exported raster can tell neighbouring
  // regions apart. Value is capped below 1 so no channel can reach 255 on all
  // three at once - pure white is reserved for "no zone".
  //
  // This scheme yields 846 distinct colours across the range 0..4095.
  // Beyond that, the hue cycle repeats and colours duplicate,
  // so allocate() throws when all distinct colours are exhausted.
  const GOLDEN_ANGLE = 137.508;
  const SATURATION = 0.65;
  const VALUE = 0.85;

  function hsvToRgb(h, s, v) {
    const c = v * s;
    const hp = (h % 360) / 60;
    const x = c * (1 - Math.abs((hp % 2) - 1));
    const m = v - c;

    let rgb;
    if (hp < 1) rgb = [c, x, 0];
    else if (hp < 2) rgb = [x, c, 0];
    else if (hp < 3) rgb = [0, c, x];
    else if (hp < 4) rgb = [0, x, c];
    else if (hp < 5) rgb = [x, 0, c];
    else rgb = [c, 0, x];

    return rgb.map((channel) => Math.round((channel + m) * 255));
  }

  function colorForIndex(index) {
    return hsvToRgb((index * GOLDEN_ANGLE) % 360, SATURATION, VALUE);
  }

  function allocate(usedColors) {
    const taken = new Set(usedColors.map((c) => c.join(',')));

    for (let i = 0; i < 4096; i += 1) {
      const candidate = colorForIndex(i);
      if (!taken.has(candidate.join(','))) return candidate;
    }

    throw new Error('palette exhausted: could not find an unused colour');
  }

  const api = { colorForIndex, allocate };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    (global.CamioEditor = global.CamioEditor || {}).palette = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
