import type { OmiManuscript } from '../types/omi';
import type { AuthorSignatureStatus, OmiPublicationSignature } from './authorSignatureApi';
import { inspectPublicationSignature, type SignatureDirectory } from './publicationSignatureVerification';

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

export function manuscriptSignatures(manuscript: OmiManuscript) {
  // Only evidence carried by this working document may be exported. The old
  // unowned browser cache is reserved for explicit, authenticated recovery.
  return readSignatures(manuscript.publicationSignatures, manuscript.id);
}

export async function recoverLegacySignatures(manuscript: OmiManuscript,
  identity: AuthorSignatureStatus['identity'], directory: SignatureDirectory) {
  const raw = globalThis.localStorage?.getItem(prefix + manuscript.id);
  if (!raw) return [];
  const existing = new Set(manuscriptSignatures(manuscript).map(s => s.signatureId));
  const recovered: OmiPublicationSignature[] = [];
  for (const signature of readSignatures(JSON.parse(raw), manuscript.id)) {
    const signer = signature.payload.signer;
    if (existing.has(signature.signatureId) || signer.issuer !== identity.issuer ||
        signer.subject !== identity.subject || signer.orcid !== identity.orcid) continue;
    // Check the independently configured issuer, signature and exact snapshot;
    // a matching manuscript/revision ID is insufficient. Leave the cache intact.
    if (await inspectPublicationSignature(manuscript, signature, directory) === 'trusted') recovered.push(signature);
  }
  return recovered;
}
