;(function (CE) {
  'use strict';

  // Read individual entries from a Blob. Never extract paths or inflate an
  // entire archive. Both layers of a SIM export use classic ZIP (no ZIP64).
  const MiB = 1024 * 1024;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const table = Uint32Array.from({ length: 256 }, (_, i) => {
    for (let j = 0; j < 8; j++) i = (i >>> 1) ^ ((i & 1) ? 0xedb88320 : 0);
    return i;
  });

  function check(ok) {
    if (!ok) throw new Error('Пошкоджений або непідтримуваний ZIP-архів.');
  }

  async function view(blob, start, size) {
    check(start >= 0 && start + size <= blob.size);
    return new DataView(await blob.slice(start, start + size).arrayBuffer());
  }

  async function open(blob) {
    check(blob.size <= 128 * MiB);
    const end = await view(blob, blob.size - 22, 22);
    const count = end.getUint16(10, true);
    const length = end.getUint32(12, true);
    const offset = end.getUint32(16, true);
    check(end.getUint32(0, true) === 0x06054b50 && !end.getUint32(4, true)
      && count === end.getUint16(8, true) && count <= 1100 && length <= 256 * 1024
      && !end.getUint16(20, true) && offset + length === blob.size - 22);
    const dir = await view(blob, offset, length);
    const entries = new Map();
    let pos = 0, total = 0;
    for (let i = 0; i < count; i++) {
      const u16 = n => dir.getUint16(pos + n, true);
      const u32 = n => dir.getUint32(pos + n, true);
      check(pos + 46 <= length && u32(0) === 0x02014b50);
      const next = pos + 46 + u16(28) + u16(30) + u16(32);
      check(next <= length);
      const name = decoder.decode(new Uint8Array(dir.buffer, pos + 46, u16(28)));
      const folder = name.endsWith('/');
      const kind = u32(38) >>> 28;
      check(!entries.has(name) && !/[\\:\0]/.test(name)
        && name.replace(/\/$/, '').split('/').every(p => p && p !== '.' && p !== '..')
        && (!kind || kind === (folder ? 4 : 8)) && !u16(34) && !(u16(8) & 1)
        && [0, 8].includes(u16(10)) && !(folder && u32(24)));
      total += u32(24);
      check(total <= 128 * MiB);
      entries.set(name, { start: u32(42), method: u16(10), crc: u32(16),
        packed: u32(20), size: u32(24) });
      pos = next;
    }
    check(pos === length);

    async function read(name, limit) {
      const entry = entries.get(name);
      if (!entry || !entry.size || entry.size > limit) {
        throw new Error('Відсутній, порожній або завеликий файл у пакеті: ' + name);
      }
      const { start, method, crc, packed, size } = entry;
      const head = await view(blob, start, 30);
      const n = head.getUint16(26, true);
      const begin = start + 30 + n + head.getUint16(28, true);
      check(head.getUint32(0, true) === 0x04034b50 && !(head.getUint16(6, true) & 1)
        && head.getUint16(8, true) === method && begin + packed <= offset
        && decoder.decode(await blob.slice(start + 30, start + 30 + n).arrayBuffer()) === name);
      let stream = blob.slice(begin, begin + packed).stream();
      if (method === 8) stream = stream.pipeThrough(new DecompressionStream('deflate-raw'));
      const reader = stream.getReader();
      const bytes = new Uint8Array(size);
      let used = 0, sum = -1;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          check(used + value.length <= size);
          bytes.set(value, used);
          used += value.length;
          for (let i = 0; i < value.length; i++) sum = table[(sum ^ value[i]) & 255] ^ (sum >>> 8);
        }
      } finally {
        await reader.cancel();
      }
      check(used === size && (~sum >>> 0) === crc);
      return bytes;
    }
    return { names: [...entries.keys()].filter(n => !n.endsWith('/')), read };
  }

  // Classic stored ZIP. PNG and compressed audio already have their own
  // codecs. Keep file bytes intact and write UTF-8 names with CRC-32.
  function pack(files) {
    const local = [], central = [];
    const encoder = new TextEncoder();
    let offset = 0, length = 0;
    check(files.size <= 1100);
    for (const [name, bytes] of files) {
      const filename = encoder.encode(name);
      check(filename.length <= 65535 && bytes instanceof Uint8Array);
      let sum = -1;
      for (let i = 0; i < bytes.length; i++) sum = table[(sum ^ bytes[i]) & 255] ^ (sum >>> 8);
      const head = new DataView(new ArrayBuffer(30));
      head.setUint32(0, 0x04034b50, true);
      head.setUint16(4, 20, true);
      head.setUint16(6, 0x800, true);
      head.setUint16(12, 33, true); // DOS epoch, 1980-01-01
      head.setUint32(14, ~sum >>> 0, true);
      head.setUint32(18, bytes.length, true);
      head.setUint32(22, bytes.length, true);
      head.setUint16(26, filename.length, true);
      const entry = new DataView(new ArrayBuffer(46));
      entry.setUint32(0, 0x02014b50, true);
      entry.setUint16(4, 20, true);
      new Uint8Array(entry.buffer, 6).set(new Uint8Array(head.buffer, 4));
      entry.setUint32(42, offset, true);
      local.push(head, filename, bytes);
      central.push(entry, filename);
      offset += 30 + filename.length + bytes.length;
      length += 46 + filename.length;
    }
    check(offset + length + 22 <= 128 * MiB && length <= 256 * 1024);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.size, true);
    end.setUint16(10, files.size, true);
    end.setUint32(12, length, true);
    end.setUint32(16, offset, true);
    return new Blob([...local, ...central, end], { type: 'application/zip' });
  }

  CE.zip = { open, pack };
})(globalThis.CamioEditor);
