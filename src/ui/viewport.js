;(function (CE) {
  'use strict';

  function attach(state, redraw) {
    const canvas = document.getElementById('canvas');
    const fit = document.getElementById('fit');
    document.getElementById('toolbar').addEventListener('click', event => {
      if (event.detail > 0) canvas.focus({ preventScroll: true });
    });
    let space = false, drag = null;

    function resize(reset = false) {
      const v = state.view;
      const oldWidth = canvas.width, oldHeight = canvas.height;
      const { width, height } = state.project.image;
      canvas.width = canvas.clientWidth;
      canvas.height = canvas.clientHeight;
      const base = Math.min(canvas.width / width, canvas.height / height) * 0.95;
      const ratio = reset ? 1 : v.scale / v.base;
      const scale = base * ratio;
      const x = reset ? width / 2 : (oldWidth / 2 - v.offsetX) / v.scale;
      const y = reset ? height / 2 : (oldHeight / 2 - v.offsetY) / v.scale;
      state.view = { base, scale, offsetX: canvas.width / 2 - x * scale,
        offsetY: canvas.height / 2 - y * scale };
      paint();
    }

    function paint() {
      const v = state.view;
      const { width, height } = state.project.image;
      // Leave a reachable strip of the image even after a long drag.
      v.offsetX = Math.min(canvas.width - 24, Math.max(24 - width * v.scale, v.offsetX));
      v.offsetY = Math.min(canvas.height - 24, Math.max(24 - height * v.scale, v.offsetY));
      fit.textContent = Math.round(100 * v.scale / v.base) + '%';
      redraw();
    }

    function zoom(factor, x = canvas.width / 2, y = canvas.height / 2) {
      const v = state.view;
      const scale = Math.max(v.base * 0.5, Math.min(v.base * 16, v.scale * factor));
      v.offsetX = x - (x - v.offsetX) * scale / v.scale;
      v.offsetY = y - (y - v.offsetY) * scale / v.scale;
      v.scale = scale;
      paint();
    }

    fit.onclick = () => resize(true);
    document.getElementById('zoom-in').onclick = () => zoom(1.25);
    document.getElementById('zoom-out').onclick = () => zoom(0.8);
    canvas.addEventListener('wheel', event => {
      if (!state.project || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      zoom(event.deltaY < 0 ? 1.15 : 1 / 1.15, event.offsetX, event.offsetY);
    }, { passive: false });

    window.addEventListener('keydown', event => {
      if (!state.project || event.code !== 'Space' || event.target.matches('input, textarea, select')) return;
      if (event.target.matches('button') && event.target.matches(':focus-visible')) return;
      event.preventDefault();
      space = true;
      canvas.classList.add('grab');
    });
    function release() {
      space = false;
      canvas.classList.remove('grab');
    }
    window.addEventListener('keyup', event => { if (event.code === 'Space') release(); });
    window.addEventListener('blur', () => { release(); drag = null; });

    // Consume pan gestures before the active tool sees them.
    canvas.addEventListener('pointerdown', event => {
      if (!state.project || !event.isPrimary || !(space || event.button === 1 || state.mode === 'pan')) return;
      event.stopImmediatePropagation();
      event.preventDefault();
      canvas.setPointerCapture(event.pointerId);
      drag = { id: event.pointerId, x: event.clientX - state.view.offsetX, y: event.clientY - state.view.offsetY };
    });
    canvas.addEventListener('pointermove', event => {
      if (drag?.id !== event.pointerId) return;
      event.stopImmediatePropagation();
      state.view.offsetX = event.clientX - drag.x;
      state.view.offsetY = event.clientY - drag.y;
      paint();
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      canvas.addEventListener(type, event => {
        if (drag?.id !== event.pointerId) return;
        event.stopImmediatePropagation();
        drag = null;
      });
    }
    new ResizeObserver(() => {
      if (state.project && (canvas.width !== canvas.clientWidth || canvas.height !== canvas.clientHeight)) resize();
    }).observe(canvas);
    return (reset = true) => resize(reset);
  }

  CE.viewport = { attach };
})(globalThis.CamioEditor);
