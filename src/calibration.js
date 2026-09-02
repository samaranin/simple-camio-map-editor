;(function (global) {
  'use strict';

  /**
   * Pixels per centimetre from a line drawn across a known real distance.
   *
   * Throws rather than returning Infinity or NaN: this value ends up in the
   * exported model, and a silently broken scale is unrecoverable later without
   * the physical map in hand.
   */
  function pixelsPerCm(line, centimetres) {
    if (!(centimetres > 0)) {
      throw new Error(`centimetres must be greater than zero, got ${centimetres}`);
    }

    const [[x1, y1], [x2, y2]] = line;
    const pixels = Math.sqrt((x2 - x1) ** 2 + (y2 - y1) ** 2);
    if (pixels === 0) {
      throw new Error('the calibration line has zero length');
    }

    return pixels / centimetres;
  }

  const api = { pixelsPerCm };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    (global.CamioEditor = global.CamioEditor || {}).calibration = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
