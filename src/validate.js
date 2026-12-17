;(function (global) {
  'use strict';

  const geometry = (typeof require === 'function')
    ? require('./geometry.js')
    : global.CamioEditor.geometry;
  const graphHelpers = (typeof require === 'function')
    ? require('./graph.js')
    : global.CamioEditor.graph;

  // Resolved on demand, not at load time. index.html loads raster.js AFTER this
  // file, so global.CamioEditor.raster does not exist yet while this IIFE runs;
  // geometry.js and graph.js are loaded before it and can be captured above.
  function rasterModule() {
    return (typeof require === 'function')
      ? require('./raster.js')
      : global.CamioEditor.raster;
  }

  const MIN_POLYGON_AREA_PX = 9;

  /**
   * Check a project and return { blocking, warnings }.
   *
   * options.rasterCoverage turns on the one rule that has to rasterise the whole
   * project. It is off by default because validate() runs on every keystroke in
   * the label fields, and rasterising a large map there would stall typing. The
   * export gate and the panel's structural re-render turn it on.
   */
  function validate(project, options) {
    const blocking = [];
    const warnings = [];
    const { rasterCoverage = false } = options || {};

    for (const zone of project.zones) {
      if (!zone.label || zone.label.trim() === '') {
        blocking.push({
          rule: 'zone-without-label',
          zoneId: zone.id,
          message: `Зона ${zone.id} без підпису — вона ніколи нічого не скаже.`,
        });
      }
    }

    const seenColors = new Map();
    for (const zone of project.zones) {
      const key = zone.color.join(',');
      if (seenColors.has(key)) {
        blocking.push({
          rule: 'duplicate-color',
          zoneId: zone.id,
          message: `Зона ${zone.id} має той самий колір ${key}, що й ${seenColors.get(key)}. `
                 + 'Застосунок звіряє кольори точно, тож одна зона заслонила б іншу.',
        });
      } else {
        seenColors.set(key, zone.id);
      }
    }

    for (const zone of project.zones) {
      if (!geometry.isSimple(zone.polygon) || zone.rings?.some(path => !geometry.isSimple(path))) {
        blocking.push({
          rule: 'self-intersecting-polygon',
          zoneId: zone.id,
          message: `Зона ${zone.id} перетинає саму себе. Правило заливки вибило б у ній `
                 + 'дірку, а дірка читається як «зони немає» — мертва пляма під пальцем.',
        });
      }
    }

    if (!project.calibration || !project.calibration.pixelsPerCm) {
      blocking.push({
        rule: 'no-calibration',
        message: 'Карту не відкалібровано. Це єдине значення, яке потім не відновити '
               + 'без фізичної карти в руках.',
      });
    }

    const { width, height } = project.image;
    for (const node of project.graph.nodes) {
      const [x, y] = node.xy;
      if (x < 0 || y < 0 || x >= width || y >= height) {
        blocking.push({
          rule: 'node-out-of-bounds',
          nodeId: node.id,
          message: `Вузол ${node.id} у точці ${x},${y} лежить поза зображенням ${width}×${height}.`,
        });
      }
    }

    const nodeIds = new Set(project.graph.nodes.map((n) => n.id));
    for (const [a, b] of graphHelpers.danglingEdges(project.graph)) {
      const missingId = !nodeIds.has(a) ? a : b;
      blocking.push({
        rule: 'dangling-edge',
        nodeId: missingId,
        message: `Ребро ${a} — ${b} вказує на вузол, якого не існує.`,
      });
    }

    // The residue a deleted zone used to leave behind. Two shapes, because the
    // freed colour does not stay free: while it is unused the node's colour
    // matches no zone, and once palette.allocate hands it to the next zone
    // drawn the orphan starts looking legitimate while quietly claiming that
    // zone's colour from the place the deleted zone used to be.
    const zoneColorKeys = new Set(project.zones.map((zone) => zone.color.join(',')));
    const nodeByZoneColor = new Map();
    for (const node of project.graph.nodes) {
      if (!node.zone) continue;
      const key = node.zone.join(',');

      if (!zoneColorKeys.has(key)) {
        blocking.push({
          rule: 'node-without-zone',
          nodeId: node.id,
          message: `Вузол ${node.id} посилається на колір зони ${key}, якого не має жодна зона. `
                 + 'Маршрут до цього кольору вів би туди, де зони вже немає, а сам колір '
                 + 'вільний і дістанеться наступній намальованій зоні.',
        });
      }

      if (nodeByZoneColor.has(key)) {
        blocking.push({
          rule: 'duplicate-color',
          nodeId: node.id,
          message: `Вузли ${nodeByZoneColor.get(key)} і ${node.id} посилаються на один колір `
                 + `зони ${key}. Пошук за цим кольором знаходить лише один із них, тож маршрут `
                 + 'до зони може повести до місця іншого вузла.',
        });
      } else {
        nodeByZoneColor.set(key, node.id);
      }
    }

    const seenNodeIds = new Set();
    for (const node of project.graph.nodes) {
      if (seenNodeIds.has(node.id)) {
        blocking.push({
          rule: 'duplicate-node-id',
          nodeId: node.id,
          message: `Два вузли мають однаковий id ${node.id}. Будь-який пошук знаходить лише `
                 + 'перший, тож другий невидимий для маршрутизації.',
        });
      } else {
        seenNodeIds.add(node.id);
      }
    }

    const originExists = project.graph.origin && nodeIds.has(project.graph.origin);
    if (!project.graph.origin) {
      blocking.push({
        rule: 'no-origin',
        message: 'Початкову точку не задано — немає «ви тут», від якого прокладати маршрут.',
      });
    } else if (!originExists) {
      blocking.push({
        rule: 'no-origin',
        message: `Початковий вузол ${project.graph.origin} не існує — немає «ви тут», від якого прокладати маршрут.`,
      });
    }

    const zoneKeysWithNodes = new Set(
      project.graph.nodes
        .filter((node) => node.zone)
        .map((node) => node.zone.join(',')),
    );
    for (const zone of project.zones) {
      if (!zoneKeysWithNodes.has(zone.color.join(','))) {
        warnings.push({
          rule: 'zone-without-node',
          zoneId: zone.id,
          message: `Зона ${zone.id} без вузла графа — вона не може бути пунктом призначення.`,
        });
      }
    }

    if (originExists) {
      const reached = graphHelpers.reachableFrom(project.graph, project.graph.origin);
      for (const node of project.graph.nodes) {
        if (!reached.has(node.id)) {
          warnings.push({
            rule: 'unreachable-node',
            nodeId: node.id,
            message: `Вузол ${node.id} недосяжний із початкової точки. Маршрутизація `
                   + 'просто не знайшла б до нього шляху.',
          });
        }
      }
    }

    if (rasterCoverage) {
      // The geometry rules above cannot see occlusion: a zone can be perfectly
      // simple, well above the sliver threshold and still contribute not one
      // pixel to the flat image, because a later zone paints over all of it.
      // The exported model would then declare a hotspot whose colour appears
      // nowhere in the PNG - a region the runtime can never trigger, which on a
      // printed map is a silent spot under a finger. Only the rasteriser knows,
      // so ask it.
      //
      // The scan is written the cheap way round: start with every declared
      // colour packed into one integer key, strike each off as its first pixel
      // turns up, and stop the moment the map is empty. Collecting the raster's
      // colours instead would allocate a string per pixel - hundreds of
      // thousands of them on a real map, several times the cost of the
      // rasterise it follows.
      const missing = new Map();
      for (const zone of project.zones) {
        const [r, g, b] = zone.color;
        missing.set(((r << 16) | (g << 8) | b), zone);
      }

      const { data } = rasterModule().rasterize(project);
      for (let i = 0; i < data.length && missing.size > 0; i += 4) {
        const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
        if (missing.has(key)) missing.delete(key);
      }

      // Map keeps insertion order, so findings stay in zone order.
      for (const zone of missing.values()) {
        blocking.push({
          rule: 'zone-with-no-pixels',
          zoneId: zone.id,
          message: `Зона ${zone.id} не покриває жодного пікселя експортованого зображення: `
                 + 'інша зона повністю її замалювала, або вона лежить поза картою. Її колір '
                 + 'не з’явиться в PNG, тож спрацювати вона не змогла б ніколи.',
        });
      }
    }

    for (const zone of project.zones) {
      if (geometry.area(zone.polygon) < MIN_POLYGON_AREA_PX) {
        warnings.push({
          rule: 'tiny-polygon',
          zoneId: zone.id,
          message: `Зона ${zone.id} завбільшки кілька пікселів — кінчик пальця її не знайде.`,
        });
      }
    }

    return { blocking, warnings };
  }

  const api = { validate, MIN_POLYGON_AREA_PX };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    (global.CamioEditor = global.CamioEditor || {}).validate = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
