;(function (CE) {
  'use strict';

  const MiB = 1024 * 1024;
  const formats = { wav: 'wav', mp3: 'mpeg', ogg: 'ogg', flac: 'flac' };

  async function decode(bytes, mask) {
    const view = new DataView(bytes.buffer);
    if (bytes.length < 33 || view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a
        || view.getUint32(12) !== 0x49484452 || bytes[24] > 8) throw new Error('Очікується PNG.');
    const w = view.getUint32(16), h = view.getUint32(20);
    if (!w || !h || w > 8192 || h > 8192 || w * h > 8000000) {
      throw new Error('Неприпустимий розмір PNG. Максимум 8 млн пікселів.');
    }
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }),
      { colorSpaceConversion: 'none' });
    try {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!mask) {
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, w, h);
      }
      ctx.drawImage(bitmap, 0, 0);
      return mask ? ctx.getImageData(0, 0, w, h) : { width: w, height: h, imageDataUrl: canvas.toDataURL() };
    } finally {
      bitmap.close();
    }
  }

  function text(value = '') {
    if (typeof value !== 'string' || value.length > 4096 || value.includes('\0')) {
      throw new Error('Некоректний текст у data.json.');
    }
    return value.trim();
  }

  function audioUrl(bytes, mime) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(reader.error);
      reader.onload = () => resolve(reader.result);
      reader.readAsDataURL(new Blob([bytes], { type: 'audio/' + mime }));
    });
  }

  async function read(file) {
    let zip = await CE.zip.open(file);
    if (/\.zip$/i.test(file.name)) {
      const packages = zip.names.filter(name => !/\.svg$/i.test(name));
      if (packages.length !== 1 || !/\.camio$/i.test(packages[0])) {
        throw new Error('У ZIP має бути один файл .camio та, за потреби, SVG.');
      }
      zip = await CE.zip.open(new Blob([await zip.read(packages[0], 128 * MiB)]));
    }
    const raw = await zip.read('data.json', MiB);
    const { metadata, hotspots, options } = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)
        || !Array.isArray(hotspots) || !hotspots.length || hotspots.length > 1000) {
      throw new Error('У data.json потрібні metadata та від 1 до 1000 зон.');
    }
    const zones = hotspots.map((item, i) => {
      const color = item?.color, label = text(item?.title);
      if (!label || !Array.isArray(color) || color.length !== 3 ||
          !color.every(c => Number.isInteger(c) && c >= 0 && c <= 255)) {
        throw new Error('Перевірте назву та RGB зони №' + (i + 1));
      }
      return { id: 'zone-' + (i + 1), color, label, description: text(item.description) };
    });
    const image = await decode(await zip.read('template.png', 16 * MiB), false);
    const mask = await decode(await zip.read('colorMap.png', 16 * MiB), true);
    if (image.width !== mask.width || image.height !== mask.height) {
      throw new Error('Розміри маски й шаблону не збігаються.');
    }
    const name = text(metadata.title) || file.name.replace(/\.(camio|zip)$/i, '');
    const project = CE.project.create({ name, ...image });
    const contours = CE.maskContours.extract(mask, zones.map(z => z.color));
    const used = new Set(['data.json', 'template.png', 'colorMap.png']);
    const recordings = [];
    let size = 0;
    for (const [i, zone] of zones.entries()) {
      const rings = contours[i].sort((a, b) => CE.geometry.area(b) - CE.geometry.area(a));
      if (!rings.every(CE.geometry.isSimple)) throw new Error('Складний перетин у зоні ' + zone.label);
      zone.polygon = rings[0];
      if (rings.length > 1) zone.rings = rings.slice(1);
      const sound = hotspots[i].sound;
      if (sound === undefined || sound === '') continue;
      const ext = typeof sound === 'string' && sound.match(/\.(wav|mp3|ogg|flac)$/i)?.[1].toLowerCase();
      if (!ext) throw new Error('Непідтримуваний формат аудіо.');
      if (!used.has(sound)) {
        const bytes = await zip.read(sound, 16 * MiB);
        size += bytes.length;
        if (size > 80 * MiB) throw new Error('Обсяг аудіо перевищує 80 МіБ.');
        recordings.push({ name: sound, url: await audioUrl(bytes, formats[ext]) });
        used.add(sound);
      }
      zone.recording = recordings.findIndex(r => r.name === sound);
    }
    if (zip.names.some(n => !used.has(n))) throw new Error('Пакет містить невідомі файли.');
    project.zones = zones;
    project.audio.recordings = recordings;
    // Carry the original document settings for subsequent export only.
    project.audio.web = { metadata, options };
    // The overview and the language become project fields that a person edits.
    // The tag is always written: it also marks the import as done.
    Object.assign(project.audio, { lang: CE.project.DEFAULT_LANGUAGE }, CE.project.fromMetadata(metadata));
    return project;
  }

  CE.webImport = { read, audioUrl, formats };
})(globalThis.CamioEditor);
