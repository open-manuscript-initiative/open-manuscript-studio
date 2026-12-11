import { capturePublicationProcessor } from './publicationProcessor';
import { readValidationResponse, validationSha256 } from './validationResponse';

export interface LocalEpubCheckReceipt {
  protocol: 'omi-epubcheck/1';
  version: '5.3.0';
  sha256: string;
  valid: boolean;
  codes: string[];
}

/** Optional author-side preflight. It is not a trusted publication receipt and
 * does not replace the receiving server's independent EPUBCheck gate.
 */
export async function validateEpubLocally(blob: Blob, signal?: AbortSignal): Promise<LocalEpubCheckReceipt> {
  const operation = AbortSignal.any([AbortSignal.timeout(120_000), ...(signal ? [signal] : [])]);
  operation.throwIfAborted();
  if (blob.size < 4 || blob.size > 32 * 1024 * 1024) throw new Error('EPUBCheck accepts EPUBs up to 32 MiB.');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (new DataView(bytes.buffer).getUint32(0, true) !== 0x04034b50) throw new Error('Invalid EPUB envelope.');
  const digest = await validationSha256(bytes);
  operation.throwIfAborted();
  // Never send an EPUB to the central server for an author-side local preflight.
  const processor = await capturePublicationProcessor(operation, 'workstation');
  const response = await processor.post('/validate/epub', 'application/epub+zip', 'application/json', blob, operation);
  const raw = await readValidationResponse(response, 4096, operation);
  const result = raw as Partial<LocalEpubCheckReceipt> | null;
  if (!result || result.protocol !== 'omi-epubcheck/1' || result.version !== '5.3.0' ||
      result.sha256 !== digest || typeof result.valid !== 'boolean' || !Array.isArray(result.codes) ||
      result.codes.length > 50 || result.codes.some(code => typeof code !== 'string' || !/^[A-Z]{2,5}-[0-9]{3}[a-z]?$/.test(code))) {
    throw new Error('Invalid EPUBCheck receipt or EPUB digest mismatch.');
  }
  operation.throwIfAborted();
  processor.assertCurrent();
  return result as LocalEpubCheckReceipt;
}
