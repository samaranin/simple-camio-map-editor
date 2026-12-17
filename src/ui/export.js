;(function (global) {
  'use strict';

  const CE = global.CamioEditor;

  function download(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  }

  function jsonBlob(value) {
    return new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' });
  }

  /**
   * Keep the name recognisable - Unicode letters (Cyrillic included), digits,
   * spaces, underscores and hyphens all survive. Only characters a filesystem
   * would actually choke on get replaced: the Windows-reserved set
   * `/ \ : * ? " < > |` and control characters. Runs of those collapse to a
   * single hyphen so "ЦНАП / поверх" doesn't turn into "ЦНАП--поверх".
   *
   * Leading dots are stripped afterwards, and the result falls back to
   * 'map' if that leaves nothing or leaves only dots and hyphens. Dots
   * are not in the unsafe set above - they are legal in a filename - but
   * a base of ".." or "." is folded into rasterPath/templatePath/audioDir
   * unescaped, so a name of ".." would put "models/../...png" in the
   * exported model, escaping the models directory, and a leading dot
   * would make a hidden directory and file on every Unix system.
   */
  function slug(name) {
    const cleaned = (name || 'map')
      .replace(/[\\/:*?"<>|\x00-\x1f]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .replace(/^\.+/, '');
    return (!cleaned || /^[.-]+$/.test(cleaned)) ? 'map' : cleaned;
  }

  function downloadProject(state) {
    const base = slug(state.project.name);
    download(jsonBlob(CE.project.serialize(state.project)),
             `${base}.camio-project.json`);
  }

  // Extensions for the image types a browser will decode into an <img>, so the
  // written template file carries the extension its bytes actually are. The
  // subtype is used as-is for anything not listed, which keeps a future format
  // honest rather than mislabelling it .png.
  const TEMPLATE_EXTENSIONS = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/bmp': 'bmp',
    'image/avif': 'avif',
    'image/svg+xml': 'svg',
  };

  /**
   * The source map image, decoded back out of the project's data: URI.
   *
   * simple_camio reads template_image as its SIFT template, so the model is
   * broken without this file on disk. Decoded with atob rather than fetch()
   * because it must stay synchronous inside the all-or-nothing block below, and
   * because a fetch of a data: URL is one more thing that can fail per browser.
   */
  function templateFile(project) {
    const match = /^data:([^;,]*)(;base64)?,([\s\S]*)$/.exec(project.image.dataUrl || '');
    if (!match) {
      throw new Error('the project holds no embedded map image, so no SIFT template can be written');
    }

    const mime = (match[1] || 'application/octet-stream').toLowerCase();
    const payload = match[3];

    let bytes;
    if (match[2]) {
      const binary = atob(payload);
      bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    } else {
      bytes = new TextEncoder().encode(decodeURIComponent(payload));
    }

    const subtype = /^image\/([a-z0-9.+-]+)$/.exec(mime);
    const extension = TEMPLATE_EXTENSIONS[mime]
      || (subtype ? subtype[1].replace(/[^a-z0-9]/g, '') : 'png');

    return { blob: new Blob([bytes], { type: mime }), extension };
  }

  /**
   * Put the rasteriser's bytes on a canvas and ask for a PNG. The canvas never
   * draws the zones itself - it only carries pixels that were already decided -
   * so there is no smoothing step that could blend a zone edge.
   */
  function rasterBlob(state) {
    const { width, height, data } = CE.raster.rasterize(state.project);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d').putImageData(new ImageData(data, width, height), 0, 0);

    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('the browser refused to encode the PNG'));
      }, 'image/png');   // PNG only: JPEG would blend every zone edge
    });
  }

  /**
   * All four files are built before any of them is written to disk. Building
   * the raster PNG is the one step that can fail (canvas.toBlob's documented
   * null-on-failure path), and decoding the template out of the data: URI is
   * another - if either happened after the project and model files were already
   * downloaded, the user would end up with a partial set on disk, a silent
   * unhandled rejection, and no sign anything is missing. That is exactly the
   * partial-but-usable-looking result the all-or-nothing rule exists to
   * prevent, so nothing is written until everything is ready.
   *
   * The template is the fourth artefact: the model names it as its SIFT
   * template, so a model exported without it points at a file that does not
   * exist and simple_camio fails at startup.
   */
  async function downloadAll(state) {
    // rasterCoverage on: this is the gate a fully occluded zone must not pass,
    // and the only place a whole-project rasterise is affordable. It costs a
    // second pass over the image on top of the one rasterBlob does below -
    // measured at ~130ms for a 960x720 map with 20 zones - but it happens once
    // per click, behind the button's disabled "working" label, rather than on
    // every keystroke and every zone drawn the way a validate-time rasterise
    // would.
    const { blocking } = CE.validate.validate(state.project, { rasterCoverage: true });
    if (blocking.length > 0) {
      window.alert(
        `Експорт заблоковано (${blocking.length}):\n\n`
        + blocking.map((f) => `• ${f.message}`).join('\n'),
      );
      return;
    }

    if (state.project.audio.recordings?.length && !window.confirm(
      'Вкладені записи залишаться у файлі проєкту. Експорт Simple CamIO використовує текст для синтезу. Продовжити?'
    )) return;
    const base = slug(state.project.name);

    try {
      // Decoded first: its real MIME type decides the template's extension, and
      // that extension goes into the model, so the model and the file on disk
      // name the same thing.
      const template = templateFile(state.project);
      const templateName = `template.${template.extension}`;
      const paths = {
        rasterPath: `models/${base}/${base}.png`,
        templatePath: `models/${base}/${templateName}`,
        audioDir: `models/${base}/Audio`,
      };

      const projectBlob = jsonBlob(CE.project.serialize(state.project));
      const modelBlob = jsonBlob(CE['export-model'].toModel(state.project, paths));
      const pngBlob = await rasterBlob(state);

      download(projectBlob, `${base}.camio-project.json`);
      download(modelBlob, `${base}.json`);
      download(pngBlob, `${base}.png`);
      download(template.blob, templateName);
    } catch (error) {
      window.alert(`Не вдалося експортувати: ${error.message}`);
    }
  }

  (global.CamioEditor = global.CamioEditor || {}).exporter = {
    downloadProject, downloadAll, rasterBlob, templateFile, download, slug,
  };
})(globalThis);
