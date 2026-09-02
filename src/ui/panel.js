;(function (global) {
  'use strict';

  const CE = global.CamioEditor;

  function swatch(color) {
    return `<span style="display:inline-block;width:12px;height:12px;`
         + `background:rgb(${color.join(',')});border:1px solid #999"></span>`;
  }

  function render(state) {
    const panel = document.getElementById('panel');
    if (!state.project) {
      panel.innerHTML = '<p>Завантаж зображення карти, або відкрий збережений проєкт вище.</p>';
      return;
    }

    const zones = state.project.zones;
    panel.innerHTML = `
      <h2 style="margin:0 0 8px;font-size:15px">Зони (${zones.length})</h2>
      <div id="zone-list"></div>
      <div class="findings" id="findings"></div>
    `;

    if (state.mode === 'calibrate') {
      const current = state.project.calibration;
      const block = document.createElement('div');
      block.innerHTML = `
        <h2 style="margin:8px 0;font-size:15px">Масштаб</h2>
        <p>${current
            ? `${current.pixelsPerCm.toFixed(2)} пікс/см`
            : 'Не задано. Проведи лінію по відомій відстані.'}</p>
        ${state.draft && state.draft.awaitingLength
          ? `<label>Довжина лінії, см:
               <input id="cm" type="number" min="0.1" step="0.1" style="width:80px"></label>
             <button id="set-cm">Застосувати</button>`
          : ''}`;
      panel.insertBefore(block, panel.firstChild);

      const button = block.querySelector('#set-cm');
      if (button) {
        button.addEventListener('click', () => {
          const centimetres = Number(block.querySelector('#cm').value);
          try {
            const value = CE.calibration.pixelsPerCm(state.draft.line, centimetres);
            state.project.calibration = {
              line: state.draft.line, centimetres, pixelsPerCm: value,
            };
            state.draft = null;
            render(state);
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
        <h2 style="margin:8px 0;font-size:15px">Граф</h2>
        <p>${graph.nodes.length} вузлів, ${graph.edges.length} ребер.
           Початок: ${graph.origin || '—'}</p>
        <button id="seed">Засіяти вузли зон</button>
        <p style="color:#71717a">Клік по вузлу — вибрати, клік по другому — ребро.
           <kbd>o</kbd> — початок, <kbd>Delete</kbd> — видалити.</p>`;
      panel.insertBefore(block, panel.firstChild);

      block.querySelector('#seed').addEventListener('click', () => {
        const existing = new Set(graph.nodes.map((n) => n.id));
        for (const node of CE.graph.seedZoneNodes(state.project.zones)) {
          if (!existing.has(node.id)) graph.nodes.push(node);
        }
        render(state);
        CE.app.redraw();
      });
    }

    const list = panel.querySelector('#zone-list');
    for (const zone of zones) {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;gap:6px;align-items:center;margin:4px 0';
      row.innerHTML = `${swatch(zone.color)}
        <input value="${zone.label.replace(/"/g, '&quot;')}"
               placeholder="Підпис зони" style="flex:1;min-width:0">
        <button title="Видалити">×</button>`;

      const input = row.querySelector('input');
      input.addEventListener('input', () => {
        // Mutates state.project (zone.label), so per the pairing rule this
        // owes the canvas a redraw() - the label is drawn on the canvas too.
        // It deliberately does NOT call the full notify(): that tears down
        // and rebuilds #zone-list, which would yank focus/cursor out of the
        // input on every keystroke. renderFindings() re-renders just the
        // findings subtree, which is the only panel part this edit affects.
        zone.label = input.value;
        renderFindings(state);
        CE.app.redraw();
      });
      input.addEventListener('focus', () => {
        // Mutates state (selectedZoneId). Only redraw(): a full notify()
        // here would rebuild #zone-list on the same tick as focusing this
        // very input, immediately un-focusing it - a user could never type.
        state.selectedZoneId = zone.id;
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
        const removed = CE.graph.removeZoneNodes(state.project.graph, zone.color);
        if (removed.includes(state.selectedNodeId)) state.selectedNodeId = null;

        if (state.selectedZoneId === zone.id) state.selectedZoneId = null;
        state.project.zones = state.project.zones.filter((z) => z.id !== zone.id);
        CE.app.notify();
        CE.app.redraw();
      });

      list.appendChild(row);
    }

    // No rasterCoverage: measured, a 960x720 map with 20 zones costs ~170ms to
    // rasterise and a 1600x1200 one with 60 zones over three seconds, and a full
    // render runs on every zone finished, every node clicked and every mode
    // switch. That is a freeze per click, so the occlusion rule belongs at the
    // export gate in ui/export.js, which runs it once and names the zone in the
    // dialog that refuses the export.
    renderFindings(state);

    const actions = document.createElement('div');
    actions.style.cssText = 'margin-top:12px;display:flex;gap:6px;flex-wrap:wrap';
    actions.innerHTML = `
      <button id="save-project">Зберегти проєкт</button>
      <button id="export-all">Експортувати все</button>`;
    panel.appendChild(actions);

    actions.querySelector('#save-project')
      .addEventListener('click', () => CE.exporter.downloadProject(state));

    const exportButton = actions.querySelector('#export-all');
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


  /**
   * Wire the static open-project input. Called once from attach(), not from
   * render(): a saved project is the only way to resume work, so this control
   * must be reachable on a fresh page, before any project exists.
   */
  function wireOpenProject(state) {
    const control = document.getElementById('open-project');
    control.addEventListener('change', (event) => {
      const file = event.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        let loaded;
        try {
          loaded = CE.project.deserialize(JSON.parse(reader.result));
        } catch (error) {
          window.alert(`Не вдалося відкрити проєкт: ${error.message}`);
          return;
        }

        const image = new Image();

        // The project is adopted only once its image has decoded, and both are
        // assigned together. Assigning the project first would leave a failed
        // or malformed data: URI pairing the NEW project's zones with the OLD
        // map image - permanently, and with nothing said - so every polygon
        // would sit over the wrong picture.
        image.onload = () => {
          state.project = loaded;
          state.image = image;
          state.draft = null;
          state.selectedZoneId = null;
          state.selectedNodeId = null;
          document.getElementById('drop').style.display = 'none';
          CE.app.fitView();
          render(state);
          CE.app.redraw();
        };

        image.onerror = () => {
          window.alert(`Не вдалося прочитати зображення карти з проєкту: ${file.name}`);
        };

        image.src = loaded.image.dataUrl;
      };

      reader.onerror = () => {
        window.alert(`Не вдалося прочитати файл: ${file.name}`);
      };

      reader.readAsText(file);
    });
  }


  function renderFindings(state, options) {
    const host = document.getElementById('findings');
    if (!host) return;

    const { blocking, warnings } = CE.validate.validate(state.project, options);
    const rows = blocking.map((f) => `<div class="finding blocking">${f.message}</div>`)
      .concat(warnings.map((f) => `<div class="finding warning">${f.message}</div>`));

    host.innerHTML = rows.length
      ? `<h2 style="margin:8px 0;font-size:15px">Перевірка</h2>${rows.join('')}`
      : '<h2 style="margin:8px 0;font-size:15px">Перевірка</h2><p>Готово до експорту.</p>';
  }

  function attach({ state }) {
    wireOpenProject(state);
    CE.app.subscribe(render);
    render(state);
  }

  (global.CamioEditor = global.CamioEditor || {}).panel = { attach, render };
})(globalThis);
