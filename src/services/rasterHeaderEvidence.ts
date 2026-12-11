/** Bounded, read-only metadata evidence. It does not decode pixels, validate
 * an ICC profile or certify the image format. Unknown/truncated headers remain
 * explicitly unknown rather than being interpreted as absence of metadata. */
export type HeaderMarker = 'present' | 'not-detected' | 'unknown';
export interface RasterHeaderEvidence {
  mediaType: 'image/png' | 'image/jpeg' | 'image/webp';
  icc: HeaderMarker;
  exif: HeaderMarker;
  animation: HeaderMarker;
}

export const RASTER_HEADER_BUDGET = 1024 * 1024;
const unknown = 'unknown' as const;
function ascii(bytes: Uint8Array, offset: number, text: string): boolean {
  return offset >= 0 && offset + text.length <= bytes.length &&
    [...text].every((character, i) => bytes[offset + i] === character.charCodeAt(0));
}
function marker(present: boolean, complete: boolean): HeaderMarker {
  return present ? 'present' : complete ? 'not-detected' : unknown;
}

export function inspectRasterHeader(input: Uint8Array): RasterHeaderEvidence | undefined {
  const bytes = input.subarray(0, RASTER_HEADER_BUDGET);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length >= 8 && [137,80,78,71,13,10,26,10].every((value, i) => bytes[i] === value)) {
    let icc = false, exif = false, animation = false, complete = false;
    for (let offset = 8; offset + 8 <= bytes.length;) {
      const length = view.getUint32(offset);
      const kind = offset + 4;
      // A complete first IDAT header establishes the end of the ICC/APNG
      // metadata region. EXIF may occur later, so absence is not asserted.
      if (ascii(bytes, kind, 'IDAT')) { complete = true; break; }
      const end = offset + 12 + length;
      if (end > bytes.length) break;
      if (ascii(bytes, kind, 'iCCP') && length > 2) icc = true;
      if (ascii(bytes, kind, 'eXIf') && length > 0) exif = true;
      if (ascii(bytes, kind, 'acTL') && length === 8) animation = true;
      if (ascii(bytes, kind, 'IEND')) break;
      offset = end;
    }
    return { mediaType: 'image/png', icc: marker(icc, complete),
      exif: marker(exif, false), animation: marker(animation, complete) };
  }

  if (bytes.length >= 2 && bytes[0] === 255 && bytes[1] === 216) {
    let icc = false, exif = false, complete = false;
    for (let offset = 2; offset < bytes.length;) {
      if (bytes[offset] !== 255) break;
      while (offset < bytes.length && bytes[offset] === 255) offset++;
      const kind = bytes[offset++];
      if (kind === 0xda) {
        if (offset + 2 <= bytes.length) {
          const length = view.getUint16(offset);
          complete = length >= 2 && offset + length <= bytes.length;
        }
        break;
      }
      if (kind === 0xd9 || kind === undefined || kind === 0) break;
      if (kind === 0x01 || (kind >= 0xd0 && kind <= 0xd7)) continue;
      if (offset + 2 > bytes.length) break;
      const length = view.getUint16(offset);
      if (length < 2 || offset + length > bytes.length) break;
      const payload = bytes.subarray(offset + 2, offset + length);
      if (kind === 0xe2 && payload.length >= 14 && ascii(payload, 0, 'ICC_PROFILE\0')) icc = true;
      if (kind === 0xe1 && ascii(payload, 0, 'Exif\0\0')) exif = true;
      offset += length;
    }
    return { mediaType: 'image/jpeg', icc: marker(icc, complete),
      exif: marker(exif, complete), animation: 'not-detected' };
  }

  if (bytes.length >= 20 && ascii(bytes, 0, 'RIFF') && ascii(bytes, 8, 'WEBP')) {
    const riffEnd = view.getUint32(4, true) + 8;
    const complete = riffEnd === input.byteLength && riffEnd >= 20;
    const kind = 12;
    const length = view.getUint32(16, true);
    if (complete && 20 + length + (length % 2) <= riffEnd) {
      // VP8X explicitly declares profile, EXIF and animation features.
      // Presence is metadata evidence, not proof the declared chunks are valid.
      if (ascii(bytes, kind, 'VP8X') && length === 10 && bytes.length >= 30) {
        const flags = bytes[20]!;
        return { mediaType: 'image/webp', icc: marker(Boolean(flags & 0x20), true),
          exif: marker(Boolean(flags & 0x08), true), animation: marker(Boolean(flags & 0x02), true) };
      }
      if ((ascii(bytes, kind, 'VP8 ') || ascii(bytes, kind, 'VP8L')) &&
          20 + length + (length % 2) === riffEnd) {
        return { mediaType: 'image/webp', icc: 'not-detected', exif: 'not-detected', animation: 'not-detected' };
      }
    }
    return { mediaType: 'image/webp', icc: unknown, exif: unknown, animation: unknown };
  }
  return undefined;
}
