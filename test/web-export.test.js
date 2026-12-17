const { test } = require('node:test');
const assert = require('node:assert/strict');

globalThis.CamioEditor = {};
require('../src/zip.js');
require('../src/ui/recordings.js');
const { zip, recordings } = globalThis.CamioEditor;

test('stored ZIP preserves UTF-8 paths, offsets and standard CRC-32', async () => {
  const files = new Map([
    ['data.json', Buffer.from('123456789')],
    ['sounds/вхід.wav', Uint8Array.of(0, 255, 2)],
  ]);
  const blob = zip.pack(files);
  const raw = Buffer.from(await blob.arrayBuffer());
  assert.equal(raw.readUInt32LE(14), 0xcbf43926);
  const archive = await zip.open(blob);
  assert.deepEqual(archive.names, [...files.keys()]);
  for (const [path, bytes] of files) {
    assert.deepEqual([...await archive.read(path, 100)], [...bytes]);
  }
});

test('only complete nonempty PCM samples can be attached as WAV', () => {
  const wav = Buffer.from('524946462600000057415645666d74201000000001000100401f0000803e00000200100064617461020000000000', 'hex');
  recordings.validate(wav, 'wav');
  assert.throws(() => recordings.validate(wav.subarray(0, -1), 'wav'));
  for (const length of [0, 1, 3]) {
    wav.writeUInt32LE(length, 40);
    assert.throws(() => recordings.validate(wav, 'wav'));
  }
});

test('compressed recordings require a supported name and matching signature', () => {
  assert.throws(() => recordings.extension('audio.wav.exe'));
  for (const [ext, header] of [['mp3', 'ID3'], ['ogg', 'OggS'], ['flac', 'fLaC']]) {
    assert.equal(recordings.extension('file.' + ext.toUpperCase()), ext);
    recordings.validate(Buffer.from(header), ext);
    assert.throws(() => recordings.validate(Buffer.from('RIFF'), ext));
  }
});
