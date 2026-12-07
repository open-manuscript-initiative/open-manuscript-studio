import { assertPortableOmiManuscript, parsePortableOmiState, toPortableOmiState } from './omiPortableFormat';
import { canonicalizeManuscriptState } from '../model/stateDigest';

/** Shared browser/server bundle entry. Only canonical core snapshots are
 * accepted; a full history envelope or a lossy normalization is rejected. */
export function validatePublicationPortableState(value: unknown): boolean {
  try {
    assertPortableOmiManuscript(value);
    const state = parsePortableOmiState(value);
    const portable = toPortableOmiState(state);
    return canonicalizeManuscriptState(value) === canonicalizeManuscriptState(portable);
  } catch {
    return false;
  }
}

export { buildPublicationInitialState } from './publicationInitialState';
export { projectStoredPublicationLayout } from './publicationLayoutCommand';
