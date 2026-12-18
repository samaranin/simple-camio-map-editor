;(function (CE) {
  'use strict';

  // Clip objects are immutable. Keep references in history, not a new copy
  // of every base64 string on each edit. Remove unused clips from live saves.
  // Review data is immutable too. It belongs to the history but not to saves.
  function snapshot({ zones, graph, calibration, audio }, review = null, texts = null) {
    if (audio.recordings) {
      const indices = new Map();
      for (const zone of zones) {
        if (zone.recording === undefined) continue;
        if (!indices.has(zone.recording)) indices.set(zone.recording, indices.size);
        zone.recording = indices.get(zone.recording);
      }
      const clips = [...indices.keys()].map(i => audio.recordings[i]);
      if (clips.length !== audio.recordings.length || clips.some((c, i) => c !== audio.recordings[i])) {
        audio.recordings = clips;
      }
    }
    // The overview and the language are the only audio settings a person edits.
    const text = { overview: audio.mapDescriptionText, lang: audio.lang };
    return { data: JSON.stringify({ zones, graph, calibration, text }), clips: audio.recordings, review, texts };
  }

  const differs = (a, b) => a.data !== b.data || a.clips !== b.clips;

  function openDatabase() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('camio-editor-drafts', 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('images');
        request.result.createObjectStore('projects');
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
  }

  function attach(state, load) {
    const undo = document.getElementById('undo');
    const redo = document.getElementById('redo');
    const status = document.getElementById('save-status');
    const drafts = document.getElementById('drafts');
    const dbReady = openDatabase().catch(() => null);
    let db, current, timer;
    let history = [], index = 0, group = null;

    function report(message) {
      status.textContent = message;
    }

    function flush() {
      clearTimeout(timer);
      const entry = current;
      if (!entry?.pending || !db) return;
      const revision = entry.revision;
      function failed() {
        if (entry === current && revision === entry.revision) {
          report('Чернетку не збережено. Збережіть файл вручну.');
        }
      }
      try {
        const tx = db.transaction(['projects', 'images'], 'readwrite');
        tx.onabort = failed;
        tx.oncomplete = () => {
          if (revision === entry.revision) {
            entry.hasImage = true;
            entry.clips = recordings;
          }
          if (entry === current && revision === entry.revision) {
            entry.pending = false;
            report('Чернетку збережено локально');
          }
        };
        const { image, audio, ...data } = CE.project.serialize(state.project);
        const { recordings, ...settings } = audio;
        data.audio = settings;
        if (!entry.hasImage || entry.clips !== recordings) {
          // Undo may schedule another save before this transaction commits.
          entry.hasImage = false;
          tx.objectStore('images').put({ ...image, recordings }, entry.key);
        }
        tx.objectStore('projects').put({ data, time: Date.now() }, entry.key);
      } catch {
        failed();
      }
    }

    function schedule() {
      current.revision++;
      current.pending = true;
      clearTimeout(timer);
      if (!db) return;
      report('Зберігаємо чернетку…');
      timer = setTimeout(flush, 300);
    }

    function buttons() {
      undo.disabled = index === 0;
      redo.disabled = index === history.length - 1;
    }

    function reset(key) {
      current = { key: key || Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-'), hasImage: !!key, clips: state.project.audio.recordings, revision: 0 };
      history = [snapshot(state.project)];
      index = 0;
      group = null;
      buttons();
      storageStatus(key);
    }

    function storageStatus(key) {
      if (db === undefined) return report('Відкриваємо локальне сховище…');
      report(db ? (key ? 'Чернетку відновлено' : 'Автозбереження після зміни')
        : 'Сховище недоступне. Зберігайте файл вручну.');
    }

    function record(input = null) {
      if (state.ai) {
        state.ai.data = CE.review.sync(state.ai.data, state.project.zones);
        state.ai.texts = CE.aiTexts.sync(state.ai.texts, state.project.zones);
      }
      const value = snapshot(state.project, state.ai?.data, state.ai?.texts);
      const changed = differs(history[index], value);
      if (!changed && history[index].review === value.review && history[index].texts === value.texts) return;
      // One focused field is one text edit, even with many keystrokes.
      if (!input || input !== group) {
        history.length = index + 1;
        history.push(value);
        if (history.length > 101) history.shift();
        index = history.length - 1;
      } else {
        history[index] = value;
      }
      group = input;
      buttons();
      if (changed) schedule();
    }

    function step(delta) {
      if (!history[index + delta]) return;
      const changed = differs(history[index], history[index + delta]);
      index += delta;
      group = null;
      const { text, ...data } = JSON.parse(history[index].data);
      Object.assign(state.project, data);
      // Merge into audio: it also holds the recordings and the shared sounds.
      const { audio } = state.project;
      audio.mapDescriptionText = text.overview;
      if (text.lang === undefined) delete audio.lang;
      else audio.lang = text.lang;
      state.project.audio.recordings = history[index].clips;
      if (state.ai) {
        state.ai.data = history[index].review;
        state.ai.texts = history[index].texts;
      }
      state.draft = state.selectedZoneId = state.selectedNodeId = null;
      buttons();
      if (changed) schedule();
      CE.app.notify();
      CE.app.redraw();
    }

    undo.onclick = () => step(-1);
    redo.onclick = () => step(1);
    document.addEventListener('focusout', () => { group = null; });
    document.addEventListener('keydown', event => {
      if (!state.project || !(event.ctrlKey || event.metaKey) || event.altKey
          || event.target.matches('input, textarea, select') || event.isComposing) return;
      if (!['KeyZ', 'KeyY'].includes(event.code)) return;
      event.preventDefault();
      step(event.code === 'KeyY' || event.shiftKey ? 1 : -1);
    });
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });

    dbReady.then(database => {
      db = database;
      if (current) storageStatus(current.hasImage);
      if (!db) {
        drafts.textContent = 'Локальні чернетки недоступні. Зберігайте проєкт у файл.';
        return;
      }
      if (current?.pending) flush();
      const cursor = db.transaction('projects').objectStore('projects').openCursor();
      const items = [];
      cursor.onsuccess = () => {
        const item = cursor.result;
        if (item) {
          items.push({ key: item.key, name: item.value.data.name, time: item.value.time });
          item.continue();
          return;
        }
        for (const { key, name, time } of items.sort((a, b) => b.time - a.time)) {
          const row = document.createElement('div');
          const restore = document.createElement('button');
          restore.textContent = 'Відновити «' + name + '» · ' + new Date(time).toLocaleString('uk-UA');
          restore.onclick = () => {
            const tx = db.transaction(['images', 'projects']);
            const image = tx.objectStore('images').get(key);
            const project = tx.objectStore('projects').get(key);
            tx.oncomplete = () => {
              if (!image.result || !project.result) return window.alert('Чернетка недоступна.');
              const { recordings, ...template } = image.result;
              const data = project.result.data;
              if (recordings) data.audio.recordings = recordings;
              load(null, false, { key, project: { ...data, image: template } });
            };
          };
          const remove = document.createElement('button');
          remove.textContent = '×';
          remove.setAttribute('aria-label', 'Видалити чернетку ' + name);
          remove.onclick = () => {
            if (!confirm('Видалити локальну чернетку «' + name + '»?')) return;
            const tx = db.transaction(['images', 'projects'], 'readwrite');
            tx.objectStore('images').delete(key);
            tx.objectStore('projects').delete(key);
            tx.oncomplete = () => row.remove();
          };
          row.append(restore, remove);
          drafts.append(row);
        }
      };
    });
    return { reset, record, flush };
  }

  CE.session = { attach };
})(globalThis.CamioEditor);
