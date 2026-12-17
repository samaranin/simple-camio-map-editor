;(function (CE) {
  'use strict';

  // Only the editing surface uses this derivative. Both exporters read
  // the unadjusted, rectified template even after a draft is reopened.
  function guide(image, tone) {
    if (!tone || !Number.isInteger(tone.brightness) || !Number.isInteger(tone.contrast)
        || tone.brightness < 50 || tone.brightness > 150 || tone.contrast < 50 || tone.contrast > 200
        || (tone.brightness === 100 && tone.contrast === 100)
        || image.naturalWidth > 2048 || image.naturalHeight > 2048) return null;
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < pixels.data.length; i++) {
      if (i % 4 !== 3) {
        pixels.data[i] = (pixels.data[i] * tone.brightness / 100 - 127.5) * tone.contrast / 100 + 127.5;
      }
    }
    ctx.putImageData(pixels, 0, 0);
    return canvas;
  }

  function attach(openProject) {
    const get = id => document.getElementById(id);
    const dialog = get('photo'), stage = get('photo-stage'), frame = get('photo-frame');
    const canvas = get('photo-canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
    const handles = get('photo-handles'), buttons = [...handles.querySelectorAll('button')];
    const next = get('photo-next'), status = get('photo-status'), tip = get('photo-tip');
    const originalTip = tip.textContent;
    const brightness = get('brightness'), contrast = get('contrast');
    let source, name, points, preview, request = 0;

    function fit() {
      const scale = Math.min((stage.clientWidth - 48) / canvas.width, (stage.clientHeight - 48) / canvas.height);
      frame.style.width = canvas.width * scale + 'px';
      frame.style.height = canvas.height * scale + 'px';
    }
    new ResizeObserver(fit).observe(stage);

    function pick() {
      request++;
      source = points = null;
      canvas.width = canvas.height = 1;
      get('photo-edit').hidden = true;
      get('photo-pick').hidden = false;
      status.textContent = '';
      brightness.value = contrast.value = 100;
    }
    get('photo-start').onclick = () => {
      pick();
      dialog.showModal();
    };
    dialog.onclose = pick;

    function update() {
      const percent = points.map(([x,y]) => [100 * x / source.width, 100 * y / source.height]);
      handles.querySelector('polygon').setAttribute('points', percent.map(p => p.join(',')).join(' '));
      buttons.forEach((button, i) => {
        button.style.left = percent[i][0] + '%';
        button.style.top = percent[i][1] + '%';
      });
      try {
        CE.perspective.plan(points);
        status.textContent = '';
        next.disabled = false;
      } catch (error) {
        status.textContent = error.message;
        next.disabled = true;
      }
    }

    function move(i, x, y) {
      points[i] = [Math.min(source.width, Math.max(0, Math.round(x))),
        Math.min(source.height, Math.max(0, Math.round(y)))];
      update();
    }
    buttons.forEach((button, i) => {
      let start;
      button.onpointerdown = event => {
        if (!event.isPrimary) return;
        button.setPointerCapture(event.pointerId);
        start = { x: event.clientX, y: event.clientY, point: points[i] };
      };
      button.onpointermove = event => {
        if (!button.hasPointerCapture(event.pointerId) || !start) return;
        const rect = canvas.getBoundingClientRect();
        move(i, start.point[0] + (event.clientX - start.x) * source.width / rect.width,
          start.point[1] + (event.clientY - start.y) * source.height / rect.height);
      };
      button.onkeydown = event => {
        const offset = { ArrowUp: [0,-1], ArrowDown: [0,1], ArrowLeft: [-1,0], ArrowRight: [1,0] }[event.key];
        if (!offset) return;
        event.preventDefault();
        const step = event.shiftKey ? 10 : 1;
        move(i, points[i][0] + offset[0] * step, points[i][1] + offset[1] * step);
      };
    });

    function adjust() {
      for (const field of [brightness, contrast]) field.nextElementSibling.value = field.value + '%';
      canvas.style.filter = 'brightness(' + brightness.value + '%) contrast(' + contrast.value + '%)';
    }
    brightness.oninput = contrast.oninput = adjust;

    function show(pixels, aligned) {
      preview = aligned;
      get('photo-pick').hidden = true;
      get('photo-edit').hidden = false;
      handles.hidden = get('photo-crop').hidden = aligned;
      get('photo-tone').hidden = !aligned;
      get('photo-back').textContent = aligned ? 'До кутів' : 'Інше фото';
      next.textContent = aligned ? 'Створити карту' : 'Вирівняти';
      tip.textContent = aligned ? 'Яскравість і контраст змінюють лише вигляд у редакторі. CamIO отримає вирівняне фото без фільтрів.' : originalTip;
      canvas.width = pixels.width;
      canvas.height = pixels.height;
      ctx.putImageData(pixels, 0, 0);
      fit();
      if (aligned) {
        adjust();
        status.textContent = pixels.width + ' × ' + pixels.height + ' пікс.';
      } else {
        canvas.style.filter = '';
        update();
      }
    }

    function reset() {
      const { width: w, height: h } = source;
      points = [[0,0], [w,0], [w,h], [0,h]];
      show(source, false);
    }
    get('photo-reset').onclick = reset;
    get('photo-back').onclick = () => preview ? show(source, false) : pick();
    get('photo-turn').onclick = () => {
      const { width, height } = source;
      const rotated = ctx.createImageData(height, width);
      const input = new Uint32Array(source.data.buffer), output = new Uint32Array(rotated.data.buffer);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) output[x * height + height - 1 - y] = input[y * width + x];
      }
      points = points.map(([x,y]) => [height - y, x]);
      points.unshift(points.pop());
      source = rotated;
      show(source, false);
    };

    async function read(event) {
      const file = event.target.files[0];
      event.target.value = '';
      if (!file) return;
      const id = ++request;
      status.textContent = 'Відкриваємо фото…';
      const url = URL.createObjectURL(file);
      try {
        if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size > 32 * 1024 * 1024) {
          throw new Error('Виберіть JPEG, PNG або WebP до 32 МіБ.');
        }
        const image = new Image();
        image.src = url;
        await image.decode();
        if (id !== request || !dialog.open) return;
        const scale = Math.min(1, 2560 / Math.max(image.naturalWidth, image.naturalHeight));
        canvas.width = Math.round(image.naturalWidth * scale);
        canvas.height = Math.round(image.naturalHeight * scale);
        if (Math.min(canvas.width, canvas.height) < 16) throw new Error('Фото занадто вузьке або мале.');
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        source = ctx.getImageData(0, 0, canvas.width, canvas.height);
        name = file.name.replace(/\.[^.]+$/, '');
        reset();
      } catch (error) {
        if (id === request) status.textContent = 'Не вдалося відкрити фото. ' + error.message;
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    get('photo-file').onchange = get('photo-camera').onchange = read;
    next.onclick = async () => {
      try {
        if (!preview) {
          const plan = CE.perspective.plan(points);
          show(new ImageData(CE.perspective.warp(source, plan), plan.width, plan.height), true);
          return;
        }
        const project = CE.project.create({ name, width: canvas.width, height: canvas.height,
          imageDataUrl: canvas.toDataURL('image/png') });
        project.image.tone = { brightness: Number(brightness.value), contrast: Number(contrast.value) };
        dialog.close();
        await openProject(project);
      } catch (error) {
        status.textContent = 'Не вдалося підготувати фото. ' + error.message;
      }
    };
  }
  CE.photo = { attach, guide };
})(globalThis.CamioEditor);
