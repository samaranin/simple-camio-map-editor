;(function (global) {
  'use strict';

  const CE = global.CamioEditor;

  const state = {
    project: null,
    image: null,
    mode: 'zones',
    draft: null,
    selectedZoneId: null,
    selectedNodeId: null,
    view: { scale: 1, offsetX: 0, offsetY: 0 },
  };

  const listeners = [];

  function subscribe(fn) { listeners.push(fn); }

  function notify() {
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

  function fitView() {
    const canvas = document.getElementById('canvas');
    canvas.width = canvas.clientWidth;
    canvas.height = canvas.clientHeight;

    const { width, height } = state.project.image;
    const scale = Math.min(canvas.width / width, canvas.height / height) * 0.95;
    state.view = {
      scale,
      offsetX: (canvas.width - width * scale) / 2,
      offsetY: (canvas.height - height * scale) / 2,
    };
  }

  function redraw() {
    const canvas = document.getElementById('canvas');
    CE.render.draw(canvas.getContext('2d'), state);
  }

  function loadImageFile(file) {
    const reader = new FileReader();

    reader.onload = () => {
      const dataUrl = reader.result;
      const image = new Image();

      image.onload = () => {
        state.image = image;
        state.project = CE.project.create({
          name: file.name.replace(/\.[^.]+$/, ''),
          imageDataUrl: dataUrl,
          width: image.naturalWidth,
          height: image.naturalHeight,
        });
        document.getElementById('drop').style.display = 'none';
        fitView();
        notify();
        redraw();
      };

      image.onerror = () => {
        window.alert(`Не вдалося прочитати зображення: ${file.name}`);
      };

      image.src = dataUrl;
    };

    reader.onerror = () => {
      window.alert(`Не вдалося прочитати файл: ${file.name}`);
    };

    reader.readAsDataURL(file);
  }

  function setMode(mode) {
    state.mode = mode;
    state.draft = null;
    // A selection made in one mode must not survive into another: a stale
    // selectedNodeId left over from graph mode would make the very next
    // node click in graph mode wire an edge to a node the user never chose
    // in this interaction, and a stale selectedZoneId is the same hazard
    // for zone-scoped UI. Clearing both here, alongside draft, keeps every
    // mode switch a clean slate.
    state.selectedNodeId = null;
    state.selectedZoneId = null;
    for (const button of document.querySelectorAll('#toolbar button')) {
      button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
    }
    notify();
    redraw();
  }

  function boot() {
    const stage = document.getElementById('stage');

    document.getElementById('file').addEventListener('change', (event) => {
      if (event.target.files[0]) loadImageFile(event.target.files[0]);
    });

    stage.addEventListener('dragover', (event) => event.preventDefault());
    stage.addEventListener('drop', (event) => {
      event.preventDefault();
      const file = event.dataTransfer.files[0];
      if (file) loadImageFile(file);
    });

    for (const button of document.querySelectorAll('#toolbar button')) {
      button.addEventListener('click', () => setMode(button.dataset.mode));
    }

    window.addEventListener('resize', () => {
      if (state.project) { fitView(); redraw(); }
    });

    CE.modes.attach({ state, canvasPoint, notify, redraw });
    if (CE.panel) CE.panel.attach({ state, notify, redraw });
  }

  CE.app = { state, boot, subscribe, notify, redraw, setMode, canvasPoint, fitView };
})(globalThis);
