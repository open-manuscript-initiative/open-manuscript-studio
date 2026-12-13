// Keep retained byte storage and its part count bounded even when a processor
// delivers many tiny chunks. Browser/network buffers are outside this budget.
const STORAGE_BLOCK_BYTES = 256 * 1024;

/** Read actual response bytes within a budget, including chunked/compressed
 * bodies whose Content-Length is absent or smaller than the decoded payload.
 * Cancellation must not keep an obsolete read pending on a remote peer.
 */
async function readBoundedChunks(
  response: Response,
  maxBytes: number,
  consume: (chunk: Uint8Array, offset: number) => void,
  signal?: AbortSignal,
): Promise<number> {
  try {
    signal?.throwIfAborted();
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new RangeError('Invalid response byte budget.');
    const declared = response.headers.get('content-length');
    if (declared !== null) {
      const length = Number(declared);
      if (!/^\d+$/.test(declared.trim()) || !Number.isSafeInteger(length)) {
        throw new Error('Invalid response Content-Length.');
      }
      if (length > maxBytes) throw new Error('Processor response exceeds its size limit.');
    }
    if (!response.body || response.body.locked || response.bodyUsed) throw new Error('Processor response body is unavailable.');
  } catch (error) {
    void response.body?.cancel(error).catch(() => {});
    throw error;
  }

  const reader = response.body!.getReader();
  let size = 0;
  const cancel = (reason: unknown) => { void reader.cancel(reason).catch(() => {}); };
  const abort = () => cancel(signal?.reason);
  signal?.addEventListener('abort', abort, { once: true });
  try {
    signal?.throwIfAborted();
    while (true) {
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
      if (done) break;
      if (!(value instanceof Uint8Array)) throw new Error('Invalid processor response body chunk.');
      if (value.byteLength > maxBytes - size) throw new Error('Processor response exceeds its size limit.');
      consume(value, size);
      size += value.byteLength;
    }
    return size;
  } catch (error) {
    cancel(error);
    throw error;
  } finally {
    signal?.removeEventListener('abort', abort);
    reader.releaseLock();
  }
}

/** The transport has already negotiated a concrete length and reserved the
 * verification memory. Fill one buffer for Web Crypto without a Blob reread. */
export async function readExactResponseBytes(
  response: Response, length: number, maxBytes: number, signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  if (!Number.isSafeInteger(length) || length < 1 || !Number.isSafeInteger(maxBytes) || length > maxBytes ||
      response.headers.get('content-length') !== String(length)) {
    void response.body?.cancel().catch(() => {});
    throw new Error('Invalid response length.');
  }
  let bytes: Uint8Array<ArrayBuffer> | undefined;
  const received = await readBoundedChunks(response, length, (chunk, offset) => {
    bytes ??= new Uint8Array(length);
    bytes.set(chunk, offset);
  }, signal);
  if (!bytes || received !== length) throw new Error('Incomplete processor response.');
  return bytes;
}

export async function readBoundedResponseBlob(
  response: Response, maxBytes: number, signal?: AbortSignal,
): Promise<Blob> {
  const parts: BlobPart[] = [];
  let block: Uint8Array<ArrayBuffer> | undefined;
  let used = 0;
  await readBoundedChunks(response, maxBytes, (value, size) => {
    let offset = 0;
    while (offset < value.byteLength) {
      block ??= new Uint8Array(Math.min(STORAGE_BLOCK_BYTES, maxBytes - size - offset));
      const length = Math.min(value.byteLength - offset, block.byteLength - used);
      block.set(value.subarray(offset, offset + length), used);
      offset += length;
      used += length;
      if (used === block.byteLength) {
        parts.push(block);
        block = undefined;
        used = 0;
      }
    }
  }, signal);
  if (block && used) parts.push(block.subarray(0, used));
  return new Blob(parts, { type: response.headers.get('content-type') ?? '' });
}
