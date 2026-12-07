import { derivePublicationBaseline } from './publicationCanonicalBaseline.js';
import { readPublicationRevisionSource } from './publicationRevisionSource.js';

type Validator = (state: unknown) => boolean;
type Initializer = (bytes: Uint8Array, documentId: string, revisionId: string, roots: readonly string[], digest: string) => Uint8Array;
type LayoutProjector = (bytes: Uint8Array, baseline: { manuscriptId: string; schema: string; baselineDigest: string; revisionId: string; studyRoots: readonly string[] },
  stored: Uint8Array, command?: unknown) => { layout: unknown; state?: Uint8Array };
type Runtime = { validate: Validator; initialize: Initializer; projectLayout: LayoutProjector };
let pending: Promise<Runtime> | undefined;

function loadValidator(): Promise<Runtime> {
  if (!pending) {
    // Relative to the compiled server module, not process.cwd().
    const url = new URL('../publication-validator/validator.mjs', import.meta.url);
    pending = import(url.href).then((module: unknown) => {
      if (!module || typeof module !== 'object'
        || !('validatePublicationPortableState' in module)
        || typeof module.validatePublicationPortableState !== 'function'
        || !('buildPublicationInitialState' in module) || typeof module.buildPublicationInitialState !== 'function'
        || !('projectStoredPublicationLayout' in module) || typeof module.projectStoredPublicationLayout !== 'function') {
        throw new Error('Shared publication validator is unavailable.');
      }
      return { validate: module.validatePublicationPortableState as Validator,
        projectLayout: module.projectStoredPublicationLayout as LayoutProjector, initialize: module.buildPublicationInitialState as Initializer };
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
  const { validate } = await loadValidator();
  const source = readPublicationRevisionSource(bytes, persistedDigest, documentId);
  return derivePublicationBaseline(source, validate);
}

/** No injectable initializer at the persistence boundary. */
export async function initializeVerifiedPublicationState(bytes: Uint8Array, documentId: string,
  revisionId: string, roots: readonly string[], digest: string): Promise<Uint8Array> {
  const { initialize } = await loadValidator();
  return new Uint8Array(initialize(bytes, documentId, revisionId, roots, digest));
}

export async function readLayoutProjector() {
  return (await loadValidator()).projectLayout;
}
