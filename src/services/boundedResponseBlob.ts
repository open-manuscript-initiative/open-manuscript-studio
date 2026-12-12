// Keep retained byte storage and its part count bounded even when a processor
// delivers many tiny chunks. Browser/network buffers are outside this budget.
const STORAGE_BLOCK_BYTES = 256 * 1024;

/** Read actual response bytes within a budget, including chunked/compressed
 * bodies whose Content-Length is absent or smaller than the decoded payload.
 * Cancellation must not keep an obsolete read pending on a remote peer.
 */
export async function readBoundedResponseBlob(
  response: Response,
  maxBytes: number,
  signal?: AbortSignal,
): Promise<Blob> {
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
  const parts: BlobPart[] = [];
  let block: Uint8Array<ArrayBuffer> | undefined;
  let used = 0;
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
      let offset = 0;
      while (offset < value.byteLength) {
        block ??= new Uint8Array(Math.min(STORAGE_BLOCK_BYTES, maxBytes - size));
        const length = Math.min(value.byteLength - offset, block.byteLength - used);
        block.set(value.subarray(offset, offset + length), used);
        offset += length;
        used += length;
        size += length;
        if (used === block.byteLength) {
          parts.push(block);
          block = undefined;
          used = 0;
        }
      }
    }
    if (block && used) parts.push(block.subarray(0, used));
    return new Blob(parts, { type: response.headers.get('content-type') ?? '' });
  } catch (error) {
    cancel(error);
    throw error;
  } finally {
    signal?.removeEventListener('abort', abort);
    reader.releaseLock();
  }
}
