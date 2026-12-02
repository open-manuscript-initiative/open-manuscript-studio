export interface StoreZipEntry {
  name: string;
  bytes: Uint8Array;
}

export function textZipEntry(name: string, value: string): StoreZipEntry {
  return { name, bytes: new TextEncoder().encode(value) };
}

/**
 * Small dependency-free ZIP writer using the STORE method.
 * Suitable for DOCX/EPUB/OMI browser exports where compression is optional.
 */
export function createStoreZip(entries: readonly StoreZipEntry[], timestamp = new Date()): Uint8Array {
  return concatBytes(storeZipParts(entries.map(entry => ({
    name: entry.name, payload: entry.bytes, size: entry.bytes.byteLength, crc: crc32(entry.bytes),
  })), timestamp));
}

/** STORE archive backed by immutable Blob parts, without concatenating the
 * entire archive or reading a complete PDF back into JS memory. */
export async function createStoreZipBlob(entries: readonly { name: string; blob: Blob }[],
  signal?: AbortSignal, timestamp = new Date()): Promise<Blob> {
  const prepared = [];
  for (const entry of entries) {
    let crc = 0xffffffff;
    for (let offset = 0; offset < entry.blob.size; offset += 1024 * 1024) {
      signal?.throwIfAborted();
      const chunk = await entry.blob.slice(offset, offset + 1024 * 1024).arrayBuffer();
      crc = updateCrc32(crc, new Uint8Array(chunk));
    }
    prepared.push({ name: entry.name, payload: entry.blob, size: entry.blob.size, crc: (crc ^ 0xffffffff) >>> 0 });
  }
  signal?.throwIfAborted();
  return new Blob(storeZipParts(prepared, timestamp), { type: 'application/zip' });
}

function storeZipParts<T>(entries: readonly { name: string; payload: T; size: number; crc: number }[],
  timestamp: Date): (Uint8Array<ArrayBuffer> | T)[] {
  const localParts: (Uint8Array<ArrayBuffer> | T)[] = [];
  const centralParts: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;
  const { time, date } = dosDateTime(timestamp);

  for (const entry of entries) {
    const name = new TextEncoder().encode(entry.name);
    const crc = entry.crc;

    const local = new Uint8Array(30 + name.length);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, 0x0800, true);
    localView.setUint16(8, 0, true);
    localView.setUint16(10, time, true);
    localView.setUint16(12, date, true);
    localView.setUint32(14, crc, true);
    localView.setUint32(18, entry.size, true);
    localView.setUint32(22, entry.size, true);
    localView.setUint16(26, name.length, true);
    localView.setUint16(28, 0, true);
    local.set(name, 30);
    localParts.push(local, entry.payload);

    const central = new Uint8Array(46 + name.length);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(8, 0x0800, true);
    centralView.setUint16(10, 0, true);
    centralView.setUint16(12, time, true);
    centralView.setUint16(14, date, true);
    centralView.setUint32(16, crc, true);
    centralView.setUint32(20, entry.size, true);
    centralView.setUint32(24, entry.size, true);
    centralView.setUint16(28, name.length, true);
    centralView.setUint16(30, 0, true);
    centralView.setUint16(32, 0, true);
    centralView.setUint16(34, 0, true);
    centralView.setUint16(36, 0, true);
    centralView.setUint32(38, 0, true);
    centralView.setUint32(42, offset, true);
    central.set(name, 46);
    centralParts.push(central);

    offset += local.length + entry.size;
  }

  const centralOffset = offset;
  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(4, 0, true);
  endView.setUint16(6, 0, true);
  endView.setUint16(8, entries.length, true);
  endView.setUint16(10, entries.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, centralOffset, true);
  endView.setUint16(20, 0, true);

  return [...localParts, ...centralParts, end];
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  const size = parts.reduce((sum, part) => sum + part.length, 0);
  const result = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

function dosDateTime(value: Date): { time: number; date: number } {
  const year = Math.max(1980, value.getFullYear());
  return {
    time:
      (value.getHours() << 11) |
      (value.getMinutes() << 5) |
      Math.floor(value.getSeconds() / 2),
    date:
      ((year - 1980) << 9) |
      ((value.getMonth() + 1) << 5) |
      value.getDate(),
  };
}

const CRC32_TABLE = Uint32Array.from({ length: 256 }, (_, value) => {
  let crc = value;
  for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  return crc >>> 0;
});
function updateCrc32(initial: number, bytes: Uint8Array): number {
  let crc = initial;
  for (const byte of bytes) crc = (crc >>> 8) ^ CRC32_TABLE[(crc ^ byte) & 0xff]!;
  return crc;
}
export function crc32(bytes: Uint8Array): number {
  return (updateCrc32(0xffffffff, bytes) ^ 0xffffffff) >>> 0;
}
