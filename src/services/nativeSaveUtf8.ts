/** Bounded UTF-8 comparison: do not allocate another document-sized
 * decoded string. Fatal streaming decode preserves exact UTF-8 semantics,
 * including split code points and a leading BOM. */
export function matchesSerializedUtf8(actual: Uint8Array, serialized: string): boolean {
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const chunkSize = 64 * 1024;
  let offset = 0;
  try {
    for (let start = 0; start < actual.byteLength; start += chunkSize) {
      const text = decoder.decode(actual.subarray(start, start + chunkSize), { stream: true });
      if (!serialized.startsWith(text, offset)) return false;
      offset += text.length;
    }
    const tail = decoder.decode();
    return serialized.startsWith(tail, offset) && offset + tail.length === serialized.length;
  } catch {
    return false;
  }
}

/** UTF-8 size preflight without constructing a document-sized Blob or byte
 * array. JS strings have at least one and at most three bytes per UTF-16
 * code unit (a surrogate pair occupies four bytes). */
export function fitsSerializedUtf8Limit(serialized: string, limit: number): boolean {
  if (serialized.length > limit) return false;
  if (serialized.length <= Math.floor(limit / 3)) return true;
  let bytes = 0;
  for (let i = 0; i < serialized.length; i++) {
    const unit = serialized.charCodeAt(i);
    if (unit <= 0x7f) bytes += 1;
    else if (unit <= 0x7ff) bytes += 2;
    else if (unit >= 0xd800 && unit <= 0xdbff
      && i + 1 < serialized.length
      && serialized.charCodeAt(i + 1) >= 0xdc00
      && serialized.charCodeAt(i + 1) <= 0xdfff) {
      bytes += 4;
      i++;
    } else bytes += 3;
    if (bytes > limit) return false;
  }
  return true;
}
