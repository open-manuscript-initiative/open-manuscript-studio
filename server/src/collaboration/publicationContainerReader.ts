import { createHash } from 'node:crypto';

const maxPackageBytes = 100 * 1024 * 1024;
const maxEntries = 8192;
const decoder = new TextDecoder('utf-8', { fatal: true });
const fail = (): never => { throw new Error('Unsupported or invalid OMI container.'); };

/** Read the exact uncompressed ZIP profile emitted by Studio. No extraction to
 * disk, decompression, extra fields, descriptors, ZIP64 or ambiguous paths.
 * The outer digest must originate from server persistence, not the request. */
export function readPublicationContainer(input: Uint8Array, persistedDigest: string) {
  if (input.length < 22 || input.length > maxPackageBytes
    || !/^[0-9a-f]{64}$/.test(persistedDigest)) return fail();
  const bytes = Buffer.from(input);
  if (createHash('sha256').update(bytes).digest('hex') !== persistedDigest) return fail();
  const end = bytes.length - 22;
  const u16 = (offset: number) => bytes.readUInt16LE(offset);
  const u32 = (offset: number) => bytes.readUInt32LE(offset);
  if (u32(end) !== 0x06054b50 || u16(end + 4) || u16(end + 6) || u16(end + 20)) return fail();
  const count = u16(end + 10);
  const central = u32(end + 16);
  if (!count || count > maxEntries || u16(end + 8) !== count
    || central + u32(end + 12) !== end) return fail();
  const entries = new Map<string, Uint8Array>();
  let cursor = central;
  let local = 0;
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > end || u32(cursor) !== 0x02014b50
      || u16(cursor + 8) !== 0x0800 || u16(cursor + 10) !== 0
      || u16(cursor + 30) || u16(cursor + 32) || u16(cursor + 34)
      || u32(cursor + 42) !== local) return fail();
    const length = u32(cursor + 24);
    const nameLength = u16(cursor + 28);
    if (!nameLength || nameLength > 1024 || cursor + 46 + nameLength > end
      || length !== u32(cursor + 20) || local + 30 + nameLength + length > central) return fail();
    const nameBytes = bytes.subarray(cursor + 46, cursor + 46 + nameLength);
    const name = decoder.decode(nameBytes);
    if (!/^[A-Za-z0-9._/-]+$/.test(name) || name.split('/').some(part => !part || part === '.' || part === '..')
      || entries.has(name)) return fail();
    if (u32(local) !== 0x04034b50 || u16(local + 6) !== 0x0800 || u16(local + 8)
      || u32(local + 14) !== u32(cursor + 16) || u32(local + 18) !== length
      || u32(local + 22) !== length || u16(local + 26) !== nameLength || u16(local + 28)
      || !bytes.subarray(local + 30, local + 30 + nameLength).equals(nameBytes)) return fail();
    const start = local + 30 + nameLength;
    entries.set(name, bytes.subarray(start, start + length));
    local = start + length;
    cursor += 46 + nameLength;
  }
  if (local !== central || cursor !== end) return fail();
  return {
    names: () => [...entries.keys()],
    read(name: string, limit: number): Uint8Array {
      const entry = entries.get(name);
      if (!entry || !Number.isSafeInteger(limit) || limit < 1 || entry.length > limit) return fail();
      return new Uint8Array(entry);
    },
  };
}
