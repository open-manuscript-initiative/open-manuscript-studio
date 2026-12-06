import { derivePublicationBaseline } from './publicationCanonicalBaseline.js';
import { readPublicationRevisionSource } from './publicationRevisionSource.js';

type Validator = (state: unknown) => boolean;
let pending: Promise<Validator> | undefined;

function loadValidator(): Promise<Validator> {
  if (!pending) {
    // Relative to the compiled server module, not process.cwd().
    const url = new URL('../publication-validator/validator.mjs', import.meta.url);
    pending = import(url.href).then((module: unknown) => {
      if (!module || typeof module !== 'object'
        || !('validatePublicationPortableState' in module)
        || typeof module.validatePublicationPortableState !== 'function') {
        throw new Error('Shared publication validator is unavailable.');
      }
      return module.validatePublicationPortableState as Validator;
    });
  }
  return pending;
}

/** Only server-persisted packages may enter this boundary. A missing build
 * artifact, invalid package or failed semantic check blocks derivation.
 * No permissive fallback or client-provided validation result. */
export async function deriveVerifiedPublicationBaseline(
  bytes: Uint8Array, persistedDigest: string, documentId: string,
) {
  const validate = await loadValidator();
  const source = readPublicationRevisionSource(bytes, persistedDigest, documentId);
  return derivePublicationBaseline(source, validate);
}
