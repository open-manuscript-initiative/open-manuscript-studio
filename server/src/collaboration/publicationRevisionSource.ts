import { createHash } from 'node:crypto';
import { verifyDeclaredRevisionDigest } from './publicationRevisionDigest.js';
import { readPublicationContainer } from './publicationContainerReader.js';

const manifestPath = 'META-INF/manifest.json';
const checksumPath = 'META-INF/checksums.json';
const documentPath = 'manuscript/document.json';
const historyPath = 'manuscript/history.json';
const mediaType = 'application/vnd.openmanuscript.omi+zip';
const fail = (): never => { throw new Error('Invalid publication revision source.'); };
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/** Integrity and head identity only. The returned state still requires OMI
 * semantic validation and canonical comparison with the committed snapshot. */
export function readPublicationRevisionSource(
  bytes: Uint8Array, persistedDigest: string, documentId: string,
) {
  const zip = readPublicationContainer(bytes, persistedDigest);
  const json = (path: string, limit: number): unknown =>
    JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(zip.read(path, limit)));
  const manifest = json(manifestPath, 2 * 1024 * 1024);
  const checksums = json(checksumPath, 2 * 1024 * 1024);
  if (!object(manifest) || manifest.format !== 'OMI'
    || manifest.containerVersion !== '0.1.0-alpha.1' || manifest.mediaType !== mediaType
    || manifest.manuscriptId !== documentId || !documentId || documentId.length > 128
    || typeof manifest.headRevisionId !== 'string' || !manifest.headRevisionId.trim()
    || manifest.headRevisionId !== manifest.headRevisionId.trim() || manifest.headRevisionId.length > 256
    || !Array.isArray(manifest.entries) || !object(checksums)
    || checksums.algorithm !== 'sha256' || checksums.canonicalization !== 'raw-bytes'
    || !Array.isArray(checksums.entries)) return fail();
  const names = new Set(zip.names());
  const declared = new Set<string>();
  for (const entry of manifest.entries) {
    if (!object(entry) || typeof entry.path !== 'string' || declared.has(entry.path)
      || !names.has(entry.path)) return fail();
    declared.add(entry.path);
  }
  if (declared.size !== names.size) return fail();
  const verified = new Set<string>();
  for (const entry of checksums.entries) {
    if (!object(entry) || typeof entry.path !== 'string' || entry.path === checksumPath
      || !names.has(entry.path) || verified.has(entry.path) || entry.algorithm !== 'sha256'
      || entry.scope !== 'raw-bytes' || typeof entry.value !== 'string'
      || !/^[0-9a-f]{64}$/.test(entry.value)
      || digest(zip.read(entry.path, 100 * 1024 * 1024)) !== entry.value) return fail();
    verified.add(entry.path);
  }
  if (verified.size !== names.size - 1
    || ![manifestPath, documentPath, historyPath, 'META-INF/mimetype'].every(path => verified.has(path))
    || new TextDecoder('utf-8', { fatal: true }).decode(zip.read('META-INF/mimetype', 256)) !== mediaType) return fail();
  const state = json(documentPath, 8 * 1024 * 1024);
  const history = json(historyPath, 64 * 1024 * 1024);
  const revisionId = manifest.headRevisionId;
  if (!object(state) || state.id !== documentId || !object(history)
    || history.versioningModelVersion !== 'OMI-SPEC-160@0.1.0'
    || history.headRevisionId !== revisionId || !object(history.revisionHistory)
    || history.revisionHistory.profile !== 'core-revision-history'
    || !['complete', 'shallow'].includes(String(history.revisionHistory.completeness))
    || history.revisionHistory.headRevisionId !== revisionId
    || !Array.isArray(history.revisionHistory.revisions)) return fail();
  const ids = new Set<string>();
  const revisions = history.revisionHistory.revisions;
  let previous: string | null = null;
  let missingDigests = 0;
  for (const revision of revisions) {
    if (!object(revision) || typeof revision.id !== 'string' || !revision.id
      || revision.id.length > 256 || revision.id.trim() !== revision.id
      || ids.has(revision.id) || !Array.isArray(revision.parentRevisionIds)
      || (previous === null
        ? revision.id !== history.revisionHistory.rootRevisionId || revision.parentRevisionIds.length !== 0
        : revision.parentRevisionIds.length !== 1 || revision.parentRevisionIds[0] !== previous)
      || (revision.revertsRevisionId !== undefined && (typeof revision.revertsRevisionId !== 'string' || !ids.has(revision.revertsRevisionId)))
      || !object(revision.snapshot)
      || revision.snapshot.manuscriptId !== documentId || !object(revision.snapshot.state)
      || revision.snapshot.state.id !== documentId) return fail();
    const status = verifyDeclaredRevisionDigest(revision.snapshot.state, revision.stateDigest);
    if (status === 'invalid') return fail();
    if (status === 'missing') missingDigests++;
    ids.add(revision.id);
    previous = revision.id;
  }
  const head = revisions.at(-1);
  if (!object(head) || head.id !== revisionId || !object(head.snapshot)
    || !object(head.snapshot.state)) return fail();
  return { documentId, revisionId, packageDigest: persistedDigest,
    portableState: state, committedState: head.snapshot.state, declaredStateDigest: head.stateDigest, missingDigests };
}
