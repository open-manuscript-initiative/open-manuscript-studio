/** Bound validation reports even when the response is chunked or compressed. */
export async function readValidationResponse(response: Response, maxBytes: number, signal: AbortSignal): Promise<unknown> {
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error('Invalid or unavailable publication validation response (HTTP ' + response.status + ').');
  }
  return readBoundedJsonBody(response, maxBytes, signal);
}

/** Callers must check the HTTP status before interpreting the body. */
export async function readBoundedJsonBody(response: Response, maxBytes: number, signal: AbortSignal): Promise<unknown> {
  if (!response.body ||
      response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json' ||
      Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel().catch(() => {});
    throw new Error('Invalid or unavailable publication validation response (HTTP ' + response.status + ').');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const chunks: string[] = [];
  let size = 0;
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new Error('Publication validation report exceeds its size limit.');
      chunks.push(decoder.decode(value, { stream: true }));
    }
    chunks.push(decoder.decode());
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally { reader.releaseLock(); }
  signal.throwIfAborted();
  return JSON.parse(chunks.join(''));
}

export async function validationSha256(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    value => value.toString(16).padStart(2, '0')).join('');
}
