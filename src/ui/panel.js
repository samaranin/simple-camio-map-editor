;(function (global) {
  'use strict';

  const CE = global.CamioEditor;

  function render(state) {
    const panel = document.getElementById('panel');
    if (!state.project) {
      return;
    }

    const zones = state.project.zones;
    const expanded = new Set([...panel.querySelectorAll('details[open]')].map(d => d.dataset.zone));
    panel.innerHTML = `
      <h2>Зони (${zones.length})</h2>
      <div id="zone-list"></div>
      <div class="findings" id="findings"></div>
    `;

    if (state.mode === 'ai') {
      panel.replaceChildren();
      CE.ai.controls(state, panel);
      return;
    }

    if (state.mode === 'edit') CE.contours.controls(state, panel);

    const recordings = state.project.audio.recordings;
    if (state.project.audio.web && !state.project.calibration) {
      const note = document.createElement('p');
      note.className = 'import-note';
      note.textContent = 'Зони відновлено з маски. Перевірте контури, задайте масштаб і позначте «Ви тут» у маршрутах. Проєкт можна зберегти одразу.';
      panel.prepend(note);
    }

    if (state.mode === 'region') CE.regionTool.controls(state, panel);

    if (state.mode === 'labels') panel.querySelector('h2').before(mapBlock(state));

    if (state.mode === 'calibrate') {
      const current = state.project.calibration;
      const block = document.createElement('div');
      block.innerHTML = `
        <h2>Масштаб</h2>
        <p>${current
            ? `${current.pixelsPerCm.toFixed(2)} пікс/см`
            : 'Поки не задано.'}</p>
        ${state.draft && state.draft.awaitingLength
          ? `<label>Довжина лінії, см:
               <input id="cm" type="number" min="0.1" step="0.1" style="width:80px"></label>
             <button id="set-cm">Застосувати</button>`
          : ''}`;
      panel.insertBefore(block, panel.firstChild);

      const button = block.querySelector('#set-cm');
      if (button) {
        const length = block.querySelector('#cm');
        length.focus();
        length.addEventListener('keydown', event => {
          if (event.key === 'Enter') button.click();
        });
        button.addEventListener('click', () => {
          const centimetres = Number(length.value);
          try {
            const value = CE.calibration.pixelsPerCm(state.draft.line, centimetres);
            state.project.calibration = {
              line: state.draft.line, centimetres, pixelsPerCm: value,
            };
            state.draft = null;
            CE.app.notify();
            CE.app.redraw();
          } catch (error) {
            window.alert(error.message);
          }
        });
      }
    }

    if (state.mode === 'graph') {
      const graph = state.project.graph;
      const block = document.createElement('div');
      block.innerHTML = `
        <h2>Маршрути</h2>
        <p id="route-summary"></p>
        <p id="origin"></p>
        <button id="seed">Додати точки для всіх зон</button>
        <p>Натисніть на дві точки, щоб їх з’єднати. Натисніть на вільне місце, щоб додати проміжну точку.</p>
        <button id="set-origin">Позначити «Ви тут» (O)</button>
        <button id="remove-node">Видалити точку</button>`;
      panel.insertBefore(block, panel.firstChild);
      block.querySelector('#route-summary').textContent =
        'Точок — ' + graph.nodes.length + ', з’єднань — ' + graph.edges.length;
      const origin = graph.nodes.find(node => node.id === graph.origin);
      const zone = origin && state.project.zones.find(z => z.id + '-node' === origin.id);
      block.querySelector('#origin').textContent = 'Початок маршруту — ' +
        (zone?.label || origin?.id || 'не задано');
      for (const action of ['set-origin', 'remove-node']) {
        const button = block.querySelector('#' + action);
        button.disabled = !state.selectedNodeId;
        button.addEventListener('click', () => CE.modes.nodeAction(state, action));
      }

      block.querySelector('#seed').addEventListener('click', () => {
        const existing = new Set(graph.nodes.map((n) => n.id));
        for (const node of CE.graph.seedZoneNodes(state.project.zones)) {
          if (!existing.has(node.id)) graph.nodes.push(node);
        }
        CE.app.notify();
        CE.app.redraw();
      });
    }

    const list = panel.querySelector('#zone-list');
    for (const zone of zones) {
      const row = document.createElement('div');
      row.innerHTML = '<span></span><input placeholder="Підпис зони"><button title="Видалити">×</button>';
      row.querySelector('span').style.backgroundColor = 'rgb(' + zone.color.join(',') + ')';
      const input = row.querySelector('input');
      input.value = zone.label;
      input.setAttribute('aria-label', 'Підпис ' + zone.id);
      row.querySelector('button').setAttribute('aria-label', 'Видалити ' + zone.id);
      input.addEventListener('input', () => {
        // Mutates state.project (zone.label), so per the pairing rule this
        // owes the canvas a redraw() - the label is drawn on the canvas too.
        // It deliberately does NOT call the full notify(): that tears down
        // and rebuilds #zone-list, which would yank focus/cursor out of the
        // input on every keystroke. renderFindings() re-renders just the
        // findings subtree, which is the only panel part this edit affects.
        zone.label = input.value;
        CE.app.record(input);
        renderFindings(state);
        CE.app.redraw();
      });
      input.addEventListener('focus', () => {
        // Mutates state (selectedZoneId). Only redraw(): a full notify()
        // here would rebuild #zone-list on the same tick as focusing this
        // very input, immediately un-focusing it - a user could never type.
        state.selectedZoneId = zone.id;
        if (state.mode === 'edit') document.getElementById('duplicate').disabled = false;
        CE.app.redraw();
      });
      row.querySelector('button').addEventListener('click', () => {
        // Mutates state.project (zones list). No focus to preserve here -
        // use the real notify() so any future subscriber besides this panel
        // also hears about it, then redraw() for the canvas.
        //
        // The zone's graph node goes with it. Left behind, it would hold a
        // colour no zone carries any more - and palette.allocate hands that
        // freed colour to the next zone drawn, so two nodes would then claim
        // one colour and a router resolving it could land on the place the
        // deleted zone used to be. The cleanup itself lives in graph.js and
        // goes through the same removeNode as the graph-mode Delete key, so the
        // two paths cannot drift, and a stale selection is cleared the way a
        // mode switch clears one - it would otherwise wire the next edge to a
        // node that no longer exists.
        if (!window.confirm('Видалити «' + (zone.label || zone.id) + '» разом із точкою та її з’єднаннями?')) return;
        const removed = CE.graph.removeZoneNodes(state.project.graph, zone.color);
        if (removed.includes(state.selectedNodeId)) state.selectedNodeId = null;

        if (state.selectedZoneId === zone.id) state.selectedZoneId = null;
        if (state.mode === 'region') state.draft = null;
        state.project.zones = state.project.zones.filter((z) => z.id !== zone.id);
        CE.app.notify();
        CE.app.redraw();
      });

      list.appendChild(row);
      if (state.mode === 'labels') {
        const details = document.createElement('details');
        const summary = document.createElement('summary');
        const field = document.createElement('textarea');
        const clip = recordings?.[zone.recording];
        details.dataset.zone = zone.id;
        details.open = expanded.has(zone.id);
        summary.textContent = clip ? 'Опис та запис' : 'Опис та аудіо';
        field.value = zone.description || '';
        field.placeholder = 'Детальний опис зони';
        field.setAttribute('aria-label', 'Опис ' + zone.id);
        field.oninput = () => {
          zone.description = field.value;
          CE.app.record(field);
        };
        details.append(summary, field);
        if (clip) {
          const audio = document.createElement('audio');
          audio.controls = true;
          audio.preload = 'none';
          audio.src = clip.url;
          const link = document.createElement('a');
          link.href = clip.url;
          link.download = zone.id + '.' + clip.name.split('.').pop().toLowerCase();
          link.textContent = 'Завантажити ' + link.download;
          details.append(audio, link);
        }
        CE.recordings.controls(details, state, zone, clip);
        list.appendChild(details);
      }
    }

    // No rasterCoverage: measured, a 960x720 map with 20 zones costs ~170ms to
    // rasterise and a 1600x1200 one with 60 zones over three seconds, and a full
    // render runs on every zone finished, every node clicked and every mode
    // switch. That is a freeze per click, so the occlusion rule belongs at the
    // export gate in ui/export.js, which runs it once and names the zone in the
    // dialog that refuses the export.
    renderFindings(state);
  }

  // Texts for the whole map: the overview that Simple CamIO speaks when a hand
  // appears, and the language that selects its voice.
  function mapBlock(state) {
    const { audio } = state.project;
    const block = document.createElement('section');
    block.id = 'map-texts';
    block.innerHTML = `
      <h2>Карта</h2>
      <label>Загальний опис<textarea id="map-text" rows="3" maxlength="4096"
        placeholder="Звучить, коли рука з’являється над картою"></textarea></label>
      <label>Мова озвучення<select id="map-lang"></select></label>`;
    const text = block.querySelector('#map-text'), lang = block.querySelector('#map-lang');
    text.value = audio.mapDescriptionText || '';
    text.oninput = () => {
      // As for zone descriptions: no rebuild, so the cursor stays in place.
      audio.mapDescriptionText = text.value;
      CE.app.record(text);
    };
    const current = CE.project.language(audio);
    const options = [['uk-UA', 'Українська'], ['en-US', 'English']];
    // Keep a tag from an imported package, so saving does not change it.
    if (!options.some(([value]) => value === current)) options.push([current, current]);
    for (const [value, name] of options) lang.add(new Option(name, value));
    lang.value = current;
    lang.onchange = () => {
      audio.lang = lang.value;
      CE.app.record();
    };
    return block;
  }

  function wireActions(state) {
    const actions = document.getElementById('actions');
    actions.querySelector('#save-project')
      .addEventListener('click', () => CE.exporter.downloadProject(state));

    const exportButton = actions.querySelector('#export-all');
    const dialog = document.getElementById('formats');
    const web = document.getElementById('export-web');
    const status = document.getElementById('format-status');
    const choose = document.getElementById('choose-format');
    choose.onclick = () => {
      status.textContent = '';
      const zones = state.project.zones;
      const sounds = zones.filter(z => z.recording !== undefined).length;
      document.getElementById('format-stats').textContent =
        'Зон: ' + zones.length + ' · З аудіозаписом: ' + sounds;
      dialog.showModal();
    };
    document.getElementById('export-native').onclick = () => {
      dialog.close();
      exportButton.click();
    };
    web.onclick = async () => {
      choose.disabled = web.disabled = true;
      status.textContent = 'Перевіряємо карту й формуємо архів…';
      try {
        const file = await CE.webExport.build(state);
        if (dialog.open) {
          CE.exporter.download(file, file.name);
          dialog.close();
        }
      } catch (error) {
        status.textContent = 'Експорт зупинено. ' + error.message;
      } finally {
        choose.disabled = web.disabled = false;
      }
    };
    const exportLabel = exportButton.textContent;
    exportButton.addEventListener('click', async () => {
      // rasterBlob can cost tens of millions of point-in-polygon tests on a
      // large map with many zones, and blocks the main thread while it runs.
      // Disable the button and relabel it so the freeze reads as "working",
      // not "broken" - restored in finally so a thrown error (a rejected
      // toBlob, a bad model) can never leave the button stuck disabled.
      exportButton.disabled = true;
      exportButton.textContent = 'Експортую…';
      try {
        // Yield one task before the stall. Setting textContent only queues a
        // repaint; rasterize() runs synchronously, so without this yield the
        // browser goes straight from the assignment into the freeze and the
        // "working" label is never painted at all.
        await new Promise((resolve) => { setTimeout(resolve, 0); });
        await CE.exporter.downloadAll(state);
      } finally {
        exportButton.disabled = false;
        exportButton.textContent = exportLabel;
      }
    });
  }


  function renderFindings(state, options) {
    const host = document.getElementById('findings');
    if (!host) return;

    const { blocking, warnings } = CE.validate.validate(state.project, options);
    host.innerHTML = '<h2>Перевірка</h2>';
    if (!blocking.length && !warnings.length) {
      host.append('Готово до експорту.');
    }
    for (const [kind, findings] of [['blocking', blocking], ['warning', warnings]]) {
      for (const finding of findings) {
        const row = document.createElement('div');
        row.className = 'finding ' + kind;
        row.textContent = (kind === 'blocking' ? 'Помилка. ' : 'Порада. ') + finding.message;
        host.appendChild(row);
      }
    }
  }

  function attach({ state }) {
    wireActions(state);
    CE.app.subscribe(render);
    render(state);
  }

  (global.CamioEditor = global.CamioEditor || {}).panel = { attach, render };
})(globalThis);
