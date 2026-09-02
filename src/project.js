;(function (global) {
  'use strict';

  const SCHEMA_VERSION = 1;

  // Paths to audio shared across every map. The editor never creates these
  // files; it only records where simple_camio should look for them.
  // The paths every shipped simple_camio model uses, verbatim. These are NOT
  // invented: models/shared/ does not exist, and initialize_system builds
  // AmbientSoundPlayer(model['crickets']) with no error handling, so a wrong
  // path here does not degrade a map - it crashes the consumer at startup.
  // test/project.test.js pins these against the three real models.
  const DEFAULT_AUDIO = Object.freeze({
    blipsound: 'MP3/quick_blip.wav',
    welcomeMessage: 'MP3/welcome.mp3',
    goodbyeMessage: 'MP3/goodbye.mp3',
    heartbeat: 'MP3/white_noise.mp3',
    crickets: 'MP3/crickets.mp3',
    mapDescriptionText: '',
  });

  function create({ name, imageDataUrl, width, height }) {
    return {
      schemaVersion: SCHEMA_VERSION,
      name: name || '',
      image: { dataUrl: imageDataUrl || '', width: width || 0, height: height || 0 },
      calibration: null,
      zones: [],
      graph: { origin: null, nodes: [], edges: [] },
      audio: Object.assign({}, DEFAULT_AUDIO),
    };
  }

  function serialize(project) {
    return {
      schemaVersion: project.schemaVersion,
      name: project.name,
      image: project.image,
      calibration: project.calibration,
      zones: project.zones,
      graph: project.graph,
      audio: project.audio,
    };
  }

  function deserialize(raw) {
    if (typeof raw !== 'object' || raw === null) {
      throw new Error('not a project file: expected an object');
    }

    const version = raw.schemaVersion;
    if (typeof version !== 'number') {
      throw new Error('not a project file: no schemaVersion');
    }
    if (version > SCHEMA_VERSION) {
      throw new Error(
        `project was written by a newer editor (schema ${version}, this build reads ${SCHEMA_VERSION})`,
      );
    }

    // Only version 1 exists so far. When version 2 arrives, migrate here in
    // ascending order, one step per version, and add a fixture per version to
    // test/fixtures/ - migration is where data loss is silent.
    return {
      schemaVersion: SCHEMA_VERSION,
      name: raw.name || '',
      image: raw.image || { dataUrl: '', width: 0, height: 0 },
      calibration: raw.calibration || null,
      zones: raw.zones || [],
      graph: raw.graph || { origin: null, nodes: [], edges: [] },
      audio: Object.assign({}, DEFAULT_AUDIO, raw.audio || {}),
    };
  }

  // One past the highest existing "zone-<n>" id. Never fills gaps left by a
  // deleted zone - an exported audio clip is keyed by zone id, so recycling
  // one after a deletion would silently reattach a stale narration to a
  // different place on the map.
  function nextZoneId(zones) {
    let highest = 0;
    for (const zone of zones) {
      const match = /^zone-(\d+)$/.exec(zone.id);
      if (match) highest = Math.max(highest, Number(match[1]));
    }
    return `zone-${highest + 1}`;
  }

  const api = { SCHEMA_VERSION, DEFAULT_AUDIO, create, serialize, deserialize, nextZoneId };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    (global.CamioEditor = global.CamioEditor || {}).project = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
