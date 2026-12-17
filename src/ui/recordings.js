;(function (CE) {
  'use strict';

  function extension(name) {
    const match = name.match(/\.(wav|mp3|ogg|flac)$/i);
    if (!match) throw new Error('Виберіть WAV, MP3, OGG або FLAC.');
    return match[1].toLowerCase();
  }

  function validPcm(bytes) {
    if (bytes.length < 44) return false;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const word = i => view.getUint16(i, true);
    const int = i => view.getUint32(i, true);
    const end = int(4) + 8;
    if (end > bytes.length || int(0) !== 0x46464952 || int(8) !== 0x45564157) return false;
    let frame = 0;
    for (let p = 12; p + 8 <= end;) {
      const length = int(p + 4);
      if (p + 8 + length > end) return false;
      if (int(p) === 0x20746d66) { // fmt
        if (length < 16 || word(p + 8) !== 1 || !int(p + 12) || ![8, 16, 24, 32].includes(word(p + 22))) return false;
        frame = word(p + 10) * word(p + 22) / 8;
      }
      if (int(p) === 0x61746164) return frame > 0 && length > 0 && length % frame === 0;
      p += 8 + length + length % 2;
    }
    return false;
  }

  function validate(bytes, ext) {
    if (!bytes.length || bytes.length > 16 * 1024 * 1024) throw new Error('Запис порожній або перевищує 16 МіБ.');
    const signature = String.fromCharCode(...bytes.subarray(0, 4));
    const valid = ext === 'wav' ? validPcm(bytes)
      : ext === 'ogg' ? signature === 'OggS'
      : ext === 'flac' ? signature === 'fLaC'
      : signature.startsWith('ID3') || (bytes[0] === 255 && (bytes[1] & 224) === 224);
    if (!valid) throw new Error('Перевірте формат і цілісність аудіо. Для WAV потрібен PCM.');
  }

  async function attach(file, state, zone) {
    if (file.size > 16 * 1024 * 1024) throw new Error('Один запис може займати до 16 МіБ.');
    const ext = extension(file.name);
    const bytes = new Uint8Array(await file.arrayBuffer());
    validate(bytes, ext);
    const url = await CE.webImport.audioUrl(bytes, CE.webImport.formats[ext]);
    // A file read may finish after undo, deletion or loading another project.
    if (!state.project.zones.includes(zone)) return;
    const audio = state.project.audio;
    const clips = audio.recordings || [];
    const existing = clips.findIndex(clip => clip.url === url);
    zone.recording = existing < 0 ? clips.length : existing;
    if (existing < 0) audio.recordings = [...clips, { name: file.name, url }];
    CE.app.notify();
  }

  function controls(details, state, zone, clip) {
    const add = document.createElement('button');
    add.textContent = clip ? 'Замінити запис' : 'Додати запис';
    add.onclick = () => {
      const picker = document.createElement('input');
      picker.type = 'file';
      picker.accept = '.wav,.mp3,.ogg,.flac';
      picker.onchange = async () => {
        if (!picker.files.length) return;
        try {
          await attach(picker.files[0], state, zone);
        } catch (error) {
          window.alert('Запис не змінено. ' + error.message);
        }
      };
      picker.click();
    };
    details.append(add);
    if (clip) {
      const remove = document.createElement('button');
      remove.textContent = 'Прибрати запис';
      remove.onclick = () => {
        delete zone.recording;
        CE.app.notify();
      };
      details.append(remove);
    }
  }

  CE.recordings = { controls, extension, validate };
})(globalThis.CamioEditor);
