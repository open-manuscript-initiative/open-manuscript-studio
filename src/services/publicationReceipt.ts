import { requestJson, toBase64Url, type OmiPublicationSignature } from './authorSignatureApi';
import {
  canonicalJson, decodeBase64Url, sha256Hex, timestampDigest, verifyPq, type SignatureDirectory,
} from './publicationSignatureVerification';

const utf8 = new TextEncoder();
type Signature = OmiPublicationSignature;

export async function signingReceipt(signature: Signature) {
  return ['Open Manuscript Studio / OMI-QES-1', 'Manuscript revision SHA-256 ' + signature.payload.stateDigest.value,
    'Author evidence SHA-256 ' + await timestampDigest(signature), 'Original timestamp SHA-256 ' +
      (signature.timestamp ? await sha256Hex(decodeBase64Url(signature.timestamp.response)) : 'absent'), ''].join('\n');
}

export async function publicationReference(signature: Signature) {
  return { signatureId: signature.signatureId, manuscriptId: signature.payload.manuscriptId,
    revisionId: signature.payload.revisionId, revisionDigest: signature.payload.stateDigest.value,
    signingReceiptDigest: await sha256Hex(utf8.encode(await signingReceipt(signature))) };
}

export interface PublicationReceipt {
  model: 'OMI-PUBLICATION-RECEIPT';
  version: '1.0';
  issuer: string;
  keyId: string;
  publicKeySpki: string;
  pqPublicKey: string;
  signature: string;
  pqSignature: string;
  payload: {
    reference: Awaited<ReturnType<typeof publicationReference>>;
    observedAt: string;
    publication: { authority: 'OJS' | 'OMP'; submissionId: number; publicationId: number;
      publishedAt: string; title: string; workflowDigest: string };
    publisher: { authors: { name: string; orcid?: string }[]; publicUrl: string;
      doi?: string; ark?: string; artifacts: { pdf?: string; html?: string } };
    archive?: { service: string; accession: string; acceptedAt: string; artifactDigest: string };
  };
}

// A portable file can supply public keys but cannot select the trust directory.
// Check this seal separately so an untrusted attachment never invalidates the author's proof.
export async function verifiedReceipt(author: Signature, receipt: PublicationReceipt, trusted?: SignatureDirectory) {
  const { signature, pqSignature, ...body } = receipt;
  if (body.model !== 'OMI-PUBLICATION-RECEIPT' || body.version !== '1.0' ||
      body.issuer !== author.evidence.origin || typeof body.payload?.publication?.title !== 'string' ||
      canonicalJson(body.payload.reference) !== canonicalJson(await publicationReference(author))) throw Error('Wrong publication.');
  const directory = trusted ?? await requestJson<SignatureDirectory>('/api/v1/signatures/trust', { cache: 'no-store' });
  const fingerprint = await sha256Hex(utf8.encode('OMI-ISSUER-1\n' + body.publicKeySpki + '\n' + body.pqPublicKey));
  const key = directory.keys.find(k => k.keyId === body.keyId && k.fingerprint === fingerprint);
  if (directory.issuer !== body.issuer || !key || !['active', 'retired'].includes(key.state)) throw Error('Unknown issuer.');
  const data = utf8.encode('OMI-PUBLICATION-RECEIPT-1\n' + canonicalJson(body));
  const publicKey = await crypto.subtle.importKey('spki', new Uint8Array(decodeBase64Url(body.publicKeySpki)),
    'Ed25519', false, ['verify']);
  const sig = new Uint8Array(decodeBase64Url(signature));
  if (toBase64Url(sig.buffer) !== signature || toBase64Url(new Uint8Array(decodeBase64Url(pqSignature)).buffer) !== pqSignature ||
      !await crypto.subtle.verify('Ed25519', publicKey, sig, data) || !await verifyPq(body.pqPublicKey, pqSignature, data))
    throw Error('Invalid publication receipt.');
  return receipt;
}

export async function exportPublicationReceipt(author: Signature) {
  if (!author.publicationReceipt) throw Error('No publication receipt.');
  await verifiedReceipt(author, author.publicationReceipt);
  return new Blob([canonicalJson({ model: 'OMI-PUBLICATION-PROOF', version: '1.0', author })],
    { type: 'application/json' });
}
