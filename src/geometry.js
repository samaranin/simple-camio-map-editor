;(function (global) {
  'use strict';

  /**
   * Shoelace sum. Positive for counter-clockwise winding in a y-down raster
   * coordinate system, negative for clockwise.
   */
  function signedArea(polygon) {
    let sum = 0;
    for (let i = 0; i < polygon.length; i += 1) {
      const [x1, y1] = polygon[i];
      const [x2, y2] = polygon[(i + 1) % polygon.length];
      sum += x1 * y2 - x2 * y1;
    }
    return sum / 2;
  }

  function area(polygon) {
    return Math.abs(signedArea(polygon));
  }

  function bounds(polygon) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x, y] of polygon) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
    return { minX, minY, maxX, maxY };
  }

  /**
   * The true area-weighted centroid, not the mean of the vertices - for a
   * concave shape those differ, and the vertex mean can even fall outside the
   * polygon. A zero-area polygon has no centroid, so fall back to the middle of
   * its bounding box rather than dividing by zero.
   */
  function centroid(polygon) {
    const a = signedArea(polygon);
    if (a === 0) {
      const b = bounds(polygon);
      return [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2];
    }

    let cx = 0;
    let cy = 0;
    for (let i = 0; i < polygon.length; i += 1) {
      const [x1, y1] = polygon[i];
      const [x2, y2] = polygon[(i + 1) % polygon.length];
      const cross = x1 * y2 - x2 * y1;
      cx += (x1 + x2) * cross;
      cy += (y1 + y2) * cross;
    }

    return [cx / (6 * a), cy / (6 * a)];
  }

  /**
   * Ray casting with a half-open edge rule: an edge counts when it straddles
   * the test row on one side only. Adjacent polygons sharing a border therefore
   * claim each boundary pixel exactly once, which is what keeps the rasteriser
   * from leaving seams or overlaps between neighbouring zones.
   */
  function pointInPolygon(point, polygon) {
    const [x, y] = point;
    let inside = false;

    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
      const [xi, yi] = polygon[i];
      const [xj, yj] = polygon[j];

      if ((yi > y) !== (yj > y)) {
        const crossX = xj + ((y - yj) / (yi - yj)) * (xi - xj);
        if (x < crossX) inside = !inside;
      }
    }

    return inside;
  }

  /** Orientation of c relative to the directed line a->b. */
  function cross(a, b, c) {
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  }

  function segmentsIntersect(p1, p2, p3, p4) {
    const d1 = cross(p3, p4, p1);
    const d2 = cross(p3, p4, p2);
    const d3 = cross(p1, p2, p3);
    const d4 = cross(p1, p2, p4);
    return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0));
  }

  /**
   * True when no two non-adjacent edges cross.
   *
   * A self-intersecting zone is easy to draw by accident - click four corners in
   * the wrong order and you get a bowtie - and the rasteriser's even-odd rule
   * would punch a hole through it. A hole reads as "no zone", which is a dead
   * spot under a finger, so the validator blocks on this.
   */
  function isSimple(polygon) {
    const n = polygon.length;
    if (n < 4) return true;

    for (let i = 0; i < n; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        if (j === i + 1) continue;              // edges sharing a vertex
        if (i === 0 && j === n - 1) continue;    // the closing edge meets the first

        const crossed = segmentsIntersect(
          polygon[i], polygon[(i + 1) % n],
          polygon[j], polygon[(j + 1) % n],
        );
        if (crossed) return false;
      }
    }

    return true;
  }

  function pointInZone(point, zone) {
    let inside = pointInPolygon(point, zone.polygon);
    for (const ring of zone.rings || []) {
      if (pointInPolygon(point, ring)) inside = !inside;
    }
    return inside;
  }

  function crossings(paths, y) {
    const cuts = [];
    for (const path of paths) {
      let [x0, y0] = path[path.length - 1];
      for (const [x1, y1] of path) {
        if ((y0 > y) !== (y1 > y)) {
          cuts.push(x0 + ((y - y0) / (y1 - y0)) * (x1 - x0));
        }
        x0 = x1;
        y0 = y1;
      }
    }
    return cuts.sort((a, b) => a - b);
  }

  // A centroid can land in a courtyard or outside an L-shaped room.
  // Keep the usual center when possible, otherwise choose an interior span.
  function zoneAnchor(zone) {
    const center = centroid(zone.polygon);
    if (pointInZone(center, zone)) return center;
    const paths = [zone.polygon, ...(zone.rings || [])];
    const { minY, maxY } = bounds(zone.polygon);
    let widest = 0, anchor = center;
    for (const fraction of [0.5, 0.25, 0.75, 0.125, 0.875]) {
      const y = minY + (maxY - minY) * fraction;
      const cuts = crossings(paths, y);
      for (let j = 0; j < cuts.length; j += 2) {
        const width = cuts[j + 1] - cuts[j];
        if (width > widest) {
          widest = width;
          anchor = [cuts[j] + width / 2, y];
        }
      }
    }
    return anchor;
  }

  const api = { crossings, zoneAnchor, pointInZone, signedArea, area, bounds, centroid, pointInPolygon, isSimple };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    (global.CamioEditor = global.CamioEditor || {}).geometry = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
