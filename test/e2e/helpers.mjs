import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Set CAMIO_PAGE to run the same scenarios against the standalone build.
export const PAGE = 'file://' + path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..',
  process.env.CAMIO_PAGE || 'index.html');

/** Load the page and fail the test on any console error or uncaught exception. */
export async function open(page) {
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.goto(PAGE);
  return errors;
}

/** A synthetic map image with corner markers, delivered through the file input. */
export async function loadImage(page, w = 800, h = 600) {
  const dataUrl = await page.evaluate(([w, h]) => {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const x = c.getContext('2d');
    x.fillStyle = '#dddddd'; x.fillRect(0, 0, w, h);
    x.fillStyle = '#333333';
    x.fillRect(0, 0, 40, 30);
    x.fillRect(w - 40, h - 30, 40, 30);
    return c.toDataURL('image/png');
  }, [w, h]);

  await page.setInputFiles('#file', {
    name: 'test-map.png',
    mimeType: 'image/png',
    buffer: Buffer.from(dataUrl.split(',')[1], 'base64'),
  });
  await page.waitForFunction(() => !!CamioEditor.app.state.image);
}

/** Image pixel -> viewport point, so a test can click where a zone really is. */
export async function at(page, ix, iy) {
  return page.evaluate(([ix, iy]) => {
    const c = document.getElementById('canvas');
    const r = c.getBoundingClientRect();
    const v = CamioEditor.app.state.view;
    return { x: r.left + v.offsetX + ix * v.scale, y: r.top + v.offsetY + iy * v.scale };
  }, [ix, iy]);
}

/** Click a closed polygon through the canvas, in image coordinates. */
export async function drawPolygon(page, points) {
  for (const [ix, iy] of points) {
    const p = await at(page, ix, iy);
    await page.mouse.click(p.x, p.y);
  }
  await page.keyboard.press('Enter');
}

export async function state(page) {
  return page.evaluate(() => JSON.parse(JSON.stringify({
    zones: CamioEditor.app.state.project.zones,
    graph: CamioEditor.app.state.project.graph,
    calibration: CamioEditor.app.state.project.calibration,
    view: CamioEditor.app.state.view,
    mode: CamioEditor.app.state.mode,
  })));
}
