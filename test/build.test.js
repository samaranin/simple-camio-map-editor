const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdtempSync, readFileSync, readdirSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..');

test('the standalone build contains every source file and needs no other file', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'camio-build-'));
  try {
    const output = path.join(dir, 'editor.html');
    execFileSync(process.execPath, [path.join(root, 'scripts/build.mjs'), output]);
    const html = readFileSync(output, 'utf8');
    const files = readdirSync(path.join(root, 'src'), { recursive: true }).filter(f => /\.(js|css)$/.test(f));
    assert.ok(files.length > 20);
    for (const file of files) assert.ok(html.includes(readFileSync(path.join(root, 'src', file), 'utf8').trimEnd()), file);
    assert.doesNotMatch(html, /<script src|<link/);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
