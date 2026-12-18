;(function (global) {
  'use strict';

  // The only value simple_camio's initialize_system accepts; anything else
  // raises ValueError there.
  const MODEL_TYPE = 'sift_2d_mediapipe';

  /**
   * Clip paths are keyed by zone id rather than by label. Labels are Ukrainian,
   * so deriving a filename from one would need transliteration, and renaming a
   * label would orphan the clip it already had.
   */
  function audioPathForZone(zone, audioDir) {
    return `${audioDir}/tts/${zone.id}.wav`;
  }

  /**
   * Where the map-level narration lands.
   *
   * Derived here rather than stored, and the stem is `map_description` with an
   * UNDERSCORE because that is simple_camio's own fixed stem
   * (src/tts/model_audio.py, MAP_DESCRIPTION_STEM). A hyphen would have the
   * synthesiser write one filename while the model referenced another - the clip
   * generated, then never loaded, permanently. Sitting under audioDir also keeps
   * two maps from colliding on one shared file.
   */
  function mapDescriptionPath(audioDir) {
    return `${audioDir}/tts/map_description.wav`;
  }

  const projects = typeof require === 'function' ? require('./project.js') : null;

  function toModel(project, { rasterPath, templatePath, audioDir }) {
    if (!project.calibration || !project.calibration.pixelsPerCm) {
      throw new Error('cannot export: the project has no calibration');
    }

    const audio = project.audio || {};

    const model = {
      name: project.name,
      modelType: MODEL_TYPE,
      filename: rasterPath,
      template_image: templatePath,
      pixels_per_cm: project.calibration.pixelsPerCm,

      map_description: mapDescriptionPath(audioDir),
      mapDescriptionText: audio.mapDescriptionText,
      blipsound: audio.blipsound,
      welcome_message: audio.welcomeMessage,
      goodbye_message: audio.goodbyeMessage,
      heartbeat: audio.heartbeat,
      crickets: audio.crickets,

      // RGB, matching what the project stores and what raster.js writes into
      // the PNG - the hotspot triple here equals the image's true RGB pixel
      // byte for byte. Nothing on this side ever reverses a triple: the BGR
      // order people associate with these colours is purely an artefact of how
      // OpenCV hands a loaded PNG to its caller on the consumer's side.
      // Swapping the channels here would make every hotspot fail to match,
      // with no error raised anywhere.
      hotspots: project.zones.map((zone) => ({
        color: zone.color.slice(),
        textDescription: zone.label,
        audioDescription: audioPathForZone(zone, audioDir),
        ...(zone.description?.trim() && {
          detailText: zone.description.trim(),
          detailAudio: audioDir + '/tts/' + zone.id + '-detail.wav',
        }),
      })),

      navigation: project.graph,
    };

    // Simple CamIO picks the narration voice by this tag. Without it the map is
    // Ukrainian, so Ukrainian maps keep exactly the JSON they had before.
    const lang = (projects || global.CamioEditor.project).language(audio);
    if (lang !== 'uk-UA') model.lang = lang;

    // Validate all seven required fields are present and non-empty before export.
    // JSON.stringify drops undefined-valued keys, so a missing field would cause
    // a KeyError in simple_camio at startup. Throw here instead.
    const required = ['modelType', 'filename', 'template_image', 'hotspots',
                      'map_description', 'crickets', 'heartbeat'];
    const missing = required.filter(key => {
      // hotspots may legitimately be an empty array; check it is an array.
      if (key === 'hotspots') {
        return !Array.isArray(model[key]);
      }
      // Other fields must be present and non-empty.
      return !model[key];
    });

    if (missing.length > 0) {
      throw new Error(`cannot export: missing required fields: ${missing.join(', ')}`);
    }

    return { model };
  }

  const api = { toModel, audioPathForZone, mapDescriptionPath, MODEL_TYPE };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    (global.CamioEditor = global.CamioEditor || {})['export-model'] = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
