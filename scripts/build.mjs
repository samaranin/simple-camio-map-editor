// Pack the editor into one HTML file. The sources still run without this step.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.resolve(process.argv[2] || path.join(root, 'dist/camio-map-editor.html'));

async function inline(html, pattern, tag) {
  const parts = html.split(pattern);
  // split() returns text and captured paths in turn.
  for (let i = 1; i < parts.length; i += 2) {
    const text = await readFile(path.join(root, parts[i]), 'utf8');
    if (text.toLowerCase().includes('</' + tag)) throw new Error(parts[i] + ' closes its own <' + tag + '> tag');
    parts[i] = '<' + tag + '>\n' + text.trimEnd() + '\n</' + tag + '>';
  }
  return parts.join('');
}

let html = await readFile(path.join(root, 'index.html'), 'utf8');
html = await inline(html, /<link rel="stylesheet" href="([^"]+)" \/>/, 'style');
html = await inline(html, /<script src="([^"]+)"><\/script>/, 'script');
const markup = html.replace(/<(script|style)>[\s\S]*?<\/\1>/g, '');
if (/<link\b|<script\b|\ssrc=/i.test(markup)) throw new Error('index.html has a file that the build does not inline');

await mkdir(path.dirname(output), { recursive: true });
await writeFile(output, html);
console.log(path.relative(process.cwd(), output) + ' — ' + Math.round(Buffer.byteLength(html) / 1024) + ' КіБ');
