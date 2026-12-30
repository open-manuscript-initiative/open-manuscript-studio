import { deflateRawSync } from 'node:zlib';
import { crc32 } from '../src/services/simpleZip.ts';

export function createZipFixture(
  entries: Array<{
    name: string;
    text: string;
    deflate?: boolean;
    declared?: number;
    crc?: number;
    descriptor?: boolean;
  }>,
): Uint8Array {
  const locals: Uint8Array[] = [],
    centrals: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = new TextEncoder().encode(entry.name),
      raw = new TextEncoder().encode(entry.text);
    const payload = entry.deflate ? new Uint8Array(deflateRawSync(raw)) : raw;
    const crc = entry.crc ?? crc32(raw),
      size = entry.declared ?? raw.length,
      flags = entry.descriptor ? 8 : 0;
    const local = new Uint8Array(30 + name.length + payload.length + (flags ? 16 : 0));
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, flags, true);
    lv.setUint16(8, entry.deflate ? 8 : 0, true);
    if (!flags) {
      lv.setUint32(14, crc, true);
      lv.setUint32(18, payload.length, true);
      lv.setUint32(22, size, true);
    }
    lv.setUint16(26, name.length, true);
    local.set(name, 30);
    local.set(payload, 30 + name.length);
    if (flags) {
      const p = 30 + name.length + payload.length;
      lv.setUint32(p, 0x08074b50, true);
      lv.setUint32(p + 4, crc, true);
      lv.setUint32(p + 8, payload.length, true);
      lv.setUint32(p + 12, size, true);
    }
    const central = new Uint8Array(46 + name.length),
      cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, flags, true);
    cv.setUint16(10, entry.deflate ? 8 : 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, payload.length, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    central.set(name, 46);
    locals.push(local);
    centrals.push(central);
    offset += local.length;
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22),
    ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  const result = new Uint8Array(offset + centralSize + 22);
  let p = 0;
  for (const part of [...locals, ...centrals, end]) {
    result.set(part, p);
    p += part.length;
  }
  return result;
}
