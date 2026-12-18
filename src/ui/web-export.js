;(function (CE) {
  'use strict';

  const MiB = 1024 * 1024;
  const defaults = {
    noTemplateDetectedMsg: true, noHandDetectedMsg: true, tooManyHandsMsg: true,
    notPointingMsg: true, noHotspotInfoMsg: true, speechSynthesis: true,
    playSounds: true, fixTactilePaper: false, debugMode: false,
    templateMatchingInterval: 0, homographyMaxAge: 500, minInliers: 20,
  };

  function checkText(value) {
    if (typeof value !== 'string' || value.length > 4096 || value.includes('\0')) {
      throw new Error('Назва або опис містить недопустимі символи чи перевищує 4096 символів.');
    }
    return value.trim();
  }

  async function png(canvas) {
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob || blob.size > 16 * MiB) throw new Error('PNG не вдалося створити або він перевищує 16 МіБ.');
    return new Uint8Array(await blob.arrayBuffer());
  }

  function images(project, image) {
    const { width, height } = project.image;
    if (!width || !height || width !== image.naturalWidth || height !== image.naturalHeight ||
        width > 8192 || height > 8192 || width * height > 8000000) {
      throw new Error('Перевірте розміри шаблону. Межа — 8192 пікселі на сторону й 8 млн загалом.');
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(image, 0, 0);
    const template = png(canvas);

    const raster = CE.raster.rasterize(project);
    ctx.putImageData(new ImageData(raster.data, width, height), 0, 0);
    return Promise.all([template, png(canvas)]);
  }

  async function build({ project, image }) {
    // Web CamIO has no route graph or physical calibration. Only validate
    // the geometry and labels that this package actually serializes.
    const { zones, audio } = project;
    if (!zones.length || zones.length > 1000) throw new Error('Потрібно від 1 до 1000 зон.');
    const issues = CE.validate.validate(project).blocking.filter(item => item.zoneId);
    if (issues.length) throw new Error(issues[0].message);
    const today = new Date().toISOString().slice(0, 10);
    // Language and overview come from the project fields only. An imported
    // package filled them once on import.
    const metadata = {
      lang: CE.project.language(audio), creationDate: today, shortDescription: '',
      longDescription: checkText(audio.mapDescriptionText || ''),
      title: checkText(project.name) || 'Карта', lastUpdate: today,
    };
    for (const key of ['creationDate', 'shortDescription']) {
      const value = audio.web?.metadata?.[key];
      if (typeof value === 'string') metadata[key] = value;
    }
    const options = { ...defaults };
    for (const key of Object.keys(defaults)) {
      const value = audio.web?.options?.[key];
      if (typeof value === typeof defaults[key]) options[key] = value;
    }
    const files = new Map(), clips = new Map();
    let total = 0;
    const hotspots = zones.map((zone, i) => {
      const { color, recording } = zone;
      if (color.length !== 3 || !color.every(c => Number.isInteger(c) && c >= 0 && c <= 255)) {
        throw new Error('Некоректний колір зони ' + zone.id);
      }
      let sound = '';
      if (recording !== undefined) {
        if (!clips.has(recording)) {
          const clip = audio.recordings?.[recording];
          if (!clip) throw new Error('Немає аудіозапису для ' + zone.label);
          const ext = CE.recordings.extension(clip.name);
          const data = clip.url.split(',')[1];
          if (!data || data.length > Math.ceil(16 * MiB / 3) * 4) throw new Error('Перевірте розмір запису.');
          const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
          CE.recordings.validate(bytes, ext);
          const path = 'sounds/zone-' + (i + 1) + '.' + ext;
          clips.set(recording, path);
          files.set(path, bytes);
        }
        sound = clips.get(recording);
        // Simple CamIO counts shared recordings once per zone on extraction.
        total += files.get(sound).length;
        if (total > 80 * MiB) throw new Error('Записи разом із повторними використаннями перевищують 80 МіБ.');
      }
      return { title: checkText(zone.label), description: checkText(zone.description || ''), color, sound };
    });
    const json = new TextEncoder().encode(JSON.stringify({ metadata, options, hotspots }));
    if (json.length > MiB) throw new Error('data.json перевищує 1 МіБ. Скоротіть описи.');
    const [template, mask] = await images(project, image);
    files.set('data.json', json);
    files.set('template.png', template);
    files.set('colorMap.png', mask);
    const file = new File([CE.zip.pack(files)], CE.exporter.slug(metadata.title) + '.camio',
      { type: 'application/zip' });
    // Check actual encoded pixels, coverage and complexity before downloading.
    await CE.webImport.read(file);
    return file;
  }

  CE.webExport = { build };
})(globalThis.CamioEditor);
