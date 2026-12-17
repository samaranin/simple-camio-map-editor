;(function (global) {
  'use strict';

  const geometry = (typeof require === 'function')
    ? require('./geometry.js')
    : global.CamioEditor.geometry;

  // What the runtime reads as "no zone here".
  const BACKGROUND = [255, 255, 255];

  // Imported masks can contain holes, separate islands and stair-step
  // boundaries. Pair crossings at pixel centers using the same even-odd
  // convention as pointInZone, without walking every edge for every pixel.
  function paintPaths(data, width, height, zone) {
    const paths = [zone.polygon, ...(zone.rings || [])];
    const [r, g, b] = zone.color;
    const bounds = geometry.bounds(paths.flat());
    for (let y = Math.max(0, Math.floor(bounds.minY)); y < Math.min(height, bounds.maxY); y++) {
      const cuts = geometry.crossings(paths, y + 0.5);
      for (let j = 0; j < cuts.length; j += 2) {
        const start = Math.max(0, Math.ceil(cuts[j] - 0.5));
        for (let x = start; x < width && x + 0.5 < cuts[j + 1]; x++) {
          const i = (y * width + x) * 4;
          data[i] = r;
          data[i + 1] = g;
          data[i + 2] = b;
        }
      }
    }
  }

  /**
   * Paint each zone's pixels directly into an RGBA buffer.
   *
   * Zones are drawn in order, so a later polygon overwrites an earlier one where
   * they overlap - which is exactly what the flat image will show, and what the
   * editor tells the user to expect.
   *
   * Pixel centres are tested, so a polygon edge falls between pixels rather than
   * producing a blended row. There is no anti-aliasing anywhere in this path.
   *
   * Channel order is RGB, and deliberately so: the zone colour in the project,
   * the hotspot colour in the exported model and the PNG's true RGB pixel are
   * one and the same triple. OpenCV hands cv2.imread's caller that pixel as
   * B,G,R, but that is a property of the loader on the consumer's side, not of
   * the file - no code here writes a reversed triple. Swapping these three
   * writes would make every hotspot fail to match with no error anywhere, and
   * no test in this file alone would notice; test/export-agreement.test.js is
   * what pins the agreement between this module and export-model.js.
   */
  function rasterize(project) {
    const { width, height } = project.image;
    const data = new Uint8ClampedArray(width * height * 4);

    for (let i = 0; i < data.length; i += 4) {
      data[i] = BACKGROUND[0];
      data[i + 1] = BACKGROUND[1];
      data[i + 2] = BACKGROUND[2];
      data[i + 3] = 255;
    }

    for (const zone of project.zones) {
      if (zone.rings || zone.polygon.length > 32) {
        paintPaths(data, width, height, zone);
        continue;
      }
      const b = geometry.bounds(zone.polygon);
      const minX = Math.max(0, Math.floor(b.minX));
      const maxX = Math.min(width - 1, Math.ceil(b.maxX));
      const minY = Math.max(0, Math.floor(b.minY));
      const maxY = Math.min(height - 1, Math.ceil(b.maxY));

      const [r, g, bl] = zone.color;

      for (let y = minY; y <= maxY; y += 1) {
        for (let x = minX; x <= maxX; x += 1) {
          if (!geometry.pointInPolygon([x + 0.5, y + 0.5], zone.polygon)) continue;

          const i = (y * width + x) * 4;
          data[i] = r;
          data[i + 1] = g;
          data[i + 2] = bl;
          data[i + 3] = 255;
        }
      }
    }

    return { width, height, data };
  }

  const api = { rasterize, BACKGROUND };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    (global.CamioEditor = global.CamioEditor || {}).raster = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
