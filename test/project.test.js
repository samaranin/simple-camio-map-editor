'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const project = require('../src/project.js');

const FIXTURE = path.join(__dirname, 'fixtures', 'project-v1.json');

function readFixture() {
  return JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
}

test('create returns an empty project at the current schema version', () => {
  const p = project.create({
    name: 'Test', imageDataUrl: 'data:image/png;base64,AAAA', width: 640, height: 480,
  });

  assert.strictEqual(p.schemaVersion, project.SCHEMA_VERSION);
  assert.strictEqual(p.name, 'Test');
  assert.strictEqual(p.image.width, 640);
  assert.strictEqual(p.calibration, null);
  assert.deepStrictEqual(p.zones, []);
  assert.strictEqual(p.graph.origin, null);
});

test('create fills the shared audio defaults', () => {
  const p = project.create({
    name: '', imageDataUrl: '', width: 1, height: 1,
  });

  assert.deepStrictEqual(p.audio, project.DEFAULT_AUDIO);
});

test('a project round-trips through serialize and deserialize unchanged', () => {
  const original = readFixture();

  const roundTripped = project.serialize(project.deserialize(original));

  assert.deepStrictEqual(roundTripped, original);
});

test('deserialize keeps polygons and labels intact', () => {
  const p = project.deserialize(readFixture());

  assert.strictEqual(p.zones.length, 1);
  assert.strictEqual(p.zones[0].label, 'Перша зона');
  assert.deepStrictEqual(p.zones[0].polygon, [[0, 0], [40, 0], [40, 30], [0, 30]]);
});

test('a file from a newer schema version is refused, not half-loaded', () => {
  const tooNew = Object.assign(readFixture(), {
    schemaVersion: project.SCHEMA_VERSION + 1,
  });

  assert.throws(
    () => project.deserialize(tooNew),
    /newer/i,
    'a newer file must be refused with a message naming the version problem',
  );
});

test('a file with no schema version is refused', () => {
  const noVersion = readFixture();
  delete noVersion.schemaVersion;

  assert.throws(() => project.deserialize(noVersion), /version/i);
});

test('deserialize fills a missing audio block with defaults rather than crashing', () => {
  const noAudio = readFixture();
  delete noAudio.audio;

  const p = project.deserialize(noAudio);

  assert.deepStrictEqual(p.audio, project.DEFAULT_AUDIO);
});

test('nextZoneId does not recycle an id after a deletion', () => {
  const zones = [{ id: 'zone-1' }, { id: 'zone-2' }, { id: 'zone-3' }];

  const remaining = zones.filter((z) => z.id !== 'zone-2');

  assert.strictEqual(project.nextZoneId(remaining), 'zone-4');
});

test('nextZoneId starts at 1 for an empty project', () => {
  assert.strictEqual(project.nextZoneId([]), 'zone-1');
});

test('nextZoneId ignores ids that do not match the pattern', () => {
  assert.strictEqual(project.nextZoneId([{ id: 'entrance' }]), 'zone-1');
});

test('DEFAULT_AUDIO matches what every shipped simple_camio model actually uses', () => {
  // The one kind of test in this repo that can check a claim about the CONSUMER.
  // The table below was read out of the three real models; models/shared/ - which
  // an earlier version of these defaults invented - does not exist, and
  // initialize_system builds AmbientSoundPlayer(model['crickets']) with no error
  // handling, so a wrong path here crashes the consumer at startup rather than
  // degrading the map. If simple_camio ever moves these files, this test is the
  // thing that should fail.
  const SHIPPED = {
    blipsound: 'MP3/quick_blip.wav',
    welcomeMessage: 'MP3/welcome.mp3',
    goodbyeMessage: 'MP3/goodbye.mp3',
    heartbeat: 'MP3/white_noise.mp3',
    crickets: 'MP3/crickets.mp3',
  };

  for (const [field, path] of Object.entries(SHIPPED)) {
    assert.strictEqual(project.DEFAULT_AUDIO[field], path, `${field} must match the shipped models`);
  }
});

test('DEFAULT_AUDIO carries no map-description path, since export derives it', () => {
  assert.ok(!('mapDescription' in project.DEFAULT_AUDIO));
  assert.strictEqual(project.DEFAULT_AUDIO.mapDescriptionText, '');
});

test('language defaults to uk-UA and accepts only language tags', () => {
  assert.strictEqual(project.language({}), 'uk-UA');
  assert.strictEqual(project.language({ lang: 'en-US' }), 'en-US');
  assert.strictEqual(project.language({ lang: 'fr_FR' }), 'fr_FR');
  for (const bad of ['', 'english!', 42, 'x'.repeat(60), 'e']) {
    assert.strictEqual(project.language({ lang: bad }), 'uk-UA', String(bad));
  }
});

test('a project saved after a .camio import takes its language and overview once', () => {
  const raw = readFixture();
  raw.audio = { ...raw.audio, mapDescriptionText: '',
    web: { metadata: { lang: 'en-GB', longDescription: '  First floor.  ' } } };
  const p = project.deserialize(raw);
  assert.strictEqual(p.audio.lang, 'en-GB');
  assert.strictEqual(p.audio.mapDescriptionText, 'First floor.');

  // The person's own fields win over the imported metadata.
  raw.audio = { ...raw.audio, lang: 'uk-UA', mapDescriptionText: 'Власний опис' };
  const own = project.deserialize(raw);
  assert.strictEqual(own.audio.lang, 'uk-UA');
  assert.strictEqual(own.audio.mapDescriptionText, 'Власний опис');
});

test('bad imported language or overview is ignored, not an error', () => {
  const raw = readFixture();
  raw.audio = { ...raw.audio, web: { metadata: { lang: 'not a tag', longDescription: 42 } } };
  const p = project.deserialize(raw);
  assert.strictEqual(p.audio.lang, 'uk-UA');
  assert.strictEqual(p.audio.mapDescriptionText, raw.audio.mapDescriptionText || '');
  // A cleared overview stays cleared once the tag marks the migration as done.
  const cleared = project.serialize(project.deserialize({ ...raw,
    audio: { ...raw.audio, web: { metadata: { longDescription: 'Опис' } } } }));
  cleared.audio.mapDescriptionText = '';
  assert.strictEqual(project.deserialize(cleared).audio.mapDescriptionText, '');
  raw.audio.web.metadata = { longDescription: 'x'.repeat(4097) };
  assert.strictEqual(project.deserialize(raw).audio.mapDescriptionText, raw.audio.mapDescriptionText || '');
});

test('fromMetadata reads only valid values', () => {
  assert.deepStrictEqual(project.fromMetadata({ lang: 'en-US', longDescription: ' A ' }),
    { lang: 'en-US', mapDescriptionText: 'A' });
  assert.deepStrictEqual(project.fromMetadata({ lang: 7, longDescription: 'a\0b' }), {});
  assert.deepStrictEqual(project.fromMetadata(null), {});
});
