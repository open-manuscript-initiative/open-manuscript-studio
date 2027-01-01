import type { OmiManuscript } from '../types/omi';
import type { OmiPublicationSignature } from './authorSignatureApi';

const prefix = 'omi.publication-signatures.v1:';

// The envelope is untrusted. Keep structurally readable evidence even when its
// cryptographic verification fails, but never render arbitrary objects in JSX.
export function readSignatures(value: unknown, id: string): OmiPublicationSignature[] {
  if (value === undefined) return [];
  const fail = () => { throw Error('Invalid or oversized publication signature collection.'); };
  if (!Array.isArray(value) || value.length > 128) return fail();
  let bytes = 0;
  const ids = new Set<string>();
  for (const item of value) {
    const p = item?.payload;
    const size = new TextEncoder().encode(JSON.stringify(item)).length;
    bytes += size;
    const { archive, qualifiedCades, publicationReceipt, ...proof } = item ?? {};
    if (archive !== undefined && (!Array.isArray(archive) || !archive.length || archive.length > 24 ||
        JSON.stringify(archive).length > 524288 || archive.some(entry =>
          typeof entry?.response !== 'string' || !/^[A-Za-z0-9_-]{1,65536}$/.test(entry.response) ||
          Object.keys(entry).some(k => k !== 'response' && k !== 'cadesDigest') ||
          (entry.cadesDigest !== undefined && (typeof entry.cadesDigest !== 'string' || !/^[a-f0-9]{64}$/.test(entry.cadesDigest)))))) return fail();
    if (qualifiedCades !== undefined && (typeof qualifiedCades !== 'string' || !/^[A-Za-z0-9_-]{16,131072}$/.test(qualifiedCades))) return fail();
    if (publicationReceipt !== undefined && (!publicationReceipt || typeof publicationReceipt !== 'object' ||
        publicationReceipt.model !== 'OMI-PUBLICATION-RECEIPT' || new TextEncoder().encode(JSON.stringify(publicationReceipt)).length > 98304)) return fail();
    if ((archive || qualifiedCades || publicationReceipt) && item.version !== '0.3.0') return fail();
    if (new TextEncoder().encode(JSON.stringify(proof)).length > 131072 || bytes > 4194304 || item?.model !== 'OMI-PUBLICATION-SIGNATURE' ||
        p?.manuscriptId !== id || ![item.signatureId, p?.revisionId, p?.signer?.displayName, p?.signer?.orcid,
          p?.signedAt].every(s => typeof s === 'string' && s.length > 0 && s.length <= 512) ||
        ids.has(item.signatureId)) return fail();
    ids.add(item.signatureId);
  }
  return value;
}

export function getPublicationSignatures(id: string): OmiPublicationSignature[] {
  try {
    const data = localStorage.getItem(prefix + id);
    return data ? readSignatures(JSON.parse(data), id) : [];
  } catch { return []; }
}

export function manuscriptSignatures(manuscript: OmiManuscript) {
  // A file's evidence takes precedence over a previous copy in this browser.
  // Never attach evidence solely because a document reused a manuscript ID.
  if (manuscript.publicationSignatures !== undefined)
    return readSignatures(manuscript.publicationSignatures, manuscript.id);
  const local = getPublicationSignatures(manuscript.id);
  return local.filter(s => manuscript.revisionHistory.revisions.some(r => r.id === s.payload.revisionId));
}

export function savePublicationSignature(signature: OmiPublicationSignature) {
  importPublicationSignatures(signature.payload.manuscriptId, [signature]);
}

export function importPublicationSignatures(id: string, signatures?: OmiPublicationSignature[]) {
  if (!signatures?.length) return;
  const byId = new Map(getPublicationSignatures(id).map(s => [s.signatureId, s]));
  for (const item of readSignatures(signatures, id)) {
    const old = byId.get(item.signatureId);
    if (old && JSON.stringify(old) !== JSON.stringify(item)) throw Error('Conflicting publication signature ID.');
    byId.set(item.signatureId, item);
  }
  localStorage.setItem(prefix + id, JSON.stringify(readSignatures([...byId.values()], id)));
}
