;(function (global) {
  'use strict';

  const CE = global.CamioEditor;

  const state = {
    project: null,
    opacity: 0.4,
    image: null,
    mode: 'zones',
    draft: null,
    selectedZoneId: null,
    selectedNodeId: null,
    view: { scale: 1, offsetX: 0, offsetY: 0 },
  };

  const listeners = [];
  let session, fitView;

  function subscribe(fn) { listeners.push(fn); }

  function notify() {
    session.record();
    for (const fn of listeners) fn(state);
  }

  function canvasPoint(event) {
    const canvas = document.getElementById('canvas');
    const rect = canvas.getBoundingClientRect();
    const { scale, offsetX, offsetY } = state.view;
    return [
      (event.clientX - rect.left - offsetX) / scale,
      (event.clientY - rect.top - offsetY) / scale,
    ];
  }

  function redraw() {
    const canvas = document.getElementById('canvas');
    CE.render.draw(canvas.getContext('2d'), state);
  }

  const hints = {
    ai: 'Виберіть пропозицію у списку або на карті. Тягніть точку чи середину контуру, щоб виправити його. Звірте межі з фізичною картою. Текст від AI потрапляє в проєкт лише кнопкою біля поля. Без вашої команди редактор нічого не надсилає.',
    region: 'Натисніть усередині області. Перевірте межі й додайте зону. Esc — скасувати.',
    edit: 'Виберіть зону. Тягніть точку, щоб змінити контур, або середину зони, щоб перемістити її. Esc — скасувати.',
    pan: 'Перетягуйте карту. Коліщатко змінює масштаб перегляду. Натисніть відсоток, щоб умістити карту.',
    zones: 'Клацайте по контуру. Enter або перша точка — замкнути, Backspace — прибрати точку, Esc — скасувати. Shift + перетягування — прямокутник.',
    labels: 'Виберіть зону на карті й введіть текст, який почує людина.',
    calibrate: 'Проведіть лінію між двома точками й введіть реальну відстань у сантиметрах.',
    graph: 'Додайте точки зон і з’єднайте їх попарно. Виберіть точку, щоб позначити «Ви тут».',
  };

  // Commit only the latest request, after both the file and image have decoded.
  let loadId = 0;
  async function load(file, isProject = false, saved = null) {
    if (state.project && !window.confirm('Замінити поточну карту? Незбережені зміни буде втрачено.')) return;
    const id = ++loadId;
    const isPackage = file && /\.(camio|zip)$/i.test(file.name);
    const loading = document.getElementById('loading');
    loading.hidden = !isPackage;
    try {
      let project;
      if (saved) {
        project = CE.project.deserialize(saved.project);
      } else if (!file) {
        project = CE.demo();
      } else if (isPackage) {
        project = await CE.webImport.read(file);
      } else if (isProject) {
        project = CE.project.deserialize(JSON.parse(await file.text()));
      }
      const image = new Image();
      if (project) {
        if (!Array.isArray(project.zones) || !Array.isArray(project.graph.nodes)
            || !Array.isArray(project.graph.edges)
            || project.zones.some(z => !Array.isArray(z.polygon) || !Array.isArray(z.color)
              || typeof z.label !== 'string')
            || (project.calibration && !Number.isFinite(project.calibration.pixelsPerCm))) {
          throw new Error('Некоректні дані проєкту.');
        }
        image.src = project.image.dataUrl;
      } else {
        image.src = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(file);
        });
      }
      await image.decode();
      if (id !== loadId) return;
      if (!project) {
        project = CE.project.create({
          name: file.name.replace(/\.[^.]+$/, ''), imageDataUrl: image.src,
          width: image.naturalWidth, height: image.naturalHeight,
        });
      }
      const guide = CE.photo.guide(image, project.image.tone);
      session.flush();
      state.guide = guide;
      state.draft = null;
      state.image = image;
      state.ai = null;
      CE.direct.cancel();
      state.project = project;
      session.reset(saved?.key);
      document.body.classList.remove('start');
      document.getElementById('title').textContent = project.name;
      fitView();
      setMode(isPackage ? 'edit' : (file || saved ? 'zones' : 'labels'));
    } catch (error) {
      if (id === loadId) window.alert('Не вдалося відкрити карту. Перевірте файл. ' + error.message);
    } finally {
      if (id === loadId) loading.hidden = true;
    }
  }

  function setMode(mode) {
    state.mode = mode;
    document.getElementById('canvas').classList.toggle('pan', mode === 'pan');
    document.getElementById('hint').textContent = hints[mode];
    document.getElementById('side').scrollTop = 0;
    state.draft = null;
    CE.reviewTool.cancel(state);
    // A selection made in one mode must not survive into another: a stale
    // selectedNodeId left over from graph mode would make the very next
    // node click in graph mode wire an edge to a node the user never chose
    // in this interaction, and a stale selectedZoneId is the same hazard
    // for zone-scoped UI. Clearing both here, alongside draft, keeps every
    // mode switch a clean slate.
    state.selectedNodeId = null;
    state.selectedZoneId = null;
    for (const button of document.querySelectorAll('#toolbar [data-mode]')) {
      button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
    }
    notify();
    // A wrapped mode hint can change the canvas height before ResizeObserver
    // runs. Use the new transform for the very first click after switching.
    const canvas = document.getElementById('canvas');
    if (canvas.height !== canvas.clientHeight || canvas.width !== canvas.clientWidth) fitView(false);
    else redraw();
  }

  function boot() {
    const stage = document.getElementById('stage');

    for (const id of ['file', 'open-project', 'import-map']) {
      document.getElementById(id).addEventListener('change', (event) => {
        const file = event.target.files[0];
        event.target.value = '';
        if (file) load(file, id !== 'file');
      });
    }
    document.getElementById('demo').addEventListener('click', () => load(null));
    document.getElementById('new').addEventListener('click', () => document.getElementById('file').click());
    stage.addEventListener('dragover', (event) => {
      event.preventDefault();
      stage.classList.add('dragging');
    });
    stage.addEventListener('dragleave', () => stage.classList.remove('dragging'));
    stage.addEventListener('drop', (event) => {
      event.preventDefault();
      stage.classList.remove('dragging');
      const file = event.dataTransfer.files[0];
      if (file) load(file, /\.json$/i.test(file.name));
    });

    for (const button of document.querySelectorAll('#toolbar [data-mode]')) {
      button.addEventListener('click', () => setMode(button.dataset.mode));
    }

    CE.photo.attach(project => load(null, false, { project }));
    session = CE.session.attach(state, load);
    fitView = CE.viewport.attach(state, redraw);

    CE.modes.attach({ state, canvasPoint, notify, redraw });
    if (CE.panel) CE.panel.attach({ state, notify, redraw });
  }

  CE.app = { state, boot, subscribe, notify, redraw, setMode, canvasPoint,
    fitView: () => fitView(), record: input => session.record(input) };
})(globalThis);
