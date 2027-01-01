import { canonicalJson, sha256Base64Url, verifyPortablePublicationSignature } from './publicationSignatureVerification';
import { savePublicationSignature } from './signatureStorage';
import { getStudioApiBaseUrl } from './studioServer';
import { createManuscriptStateDigest } from '../model/stateDigest';
import { getExternalIdentifierValue } from '../model/identity';
import type { OmiManuscript } from '../types/omi';

export interface OmiCredentialIssuerAttestation {
  model: 'OMI-SIGNING-CREDENTIAL-ATTESTATION';
  version: '0.1.0' | '0.2.0';
  pqSignature?: string;
  protected: string;
  payload: string;
  signature: string;
  issuerKey: {
    issuer: string;
    keyId: string;
    algorithm: 'Ed25519';
    pqPublicKey?: string;
    publicKeySpki: string;
    fingerprint: string;
  };
}

export interface OmiPublicationSignature {
  model: 'OMI-PUBLICATION-SIGNATURE';
  version: '0.1.0' | '0.2.0' | '0.3.0';
  // Detached evidence. Never trust a validation status imported from a file.
  archive?: { response: string; cadesDigest?: string }[];
  qualifiedCades?: string;
  publicationReceipt?: import('./publicationReceipt').PublicationReceipt;
  timestamp?: { format: 'RFC3161'; response: string };
  signatureId: string;
  payload: {
    model: 'OMI-PUBLICATION-SIGNATURE';
    version: '0.1.0' | '0.2.0' | '0.3.0';
    timestampRequired?: boolean;
    manuscriptId: string;
    revisionId: string;
    stateDigest: {
      algorithm: 'sha256';
      value: string;
      canonicalization: 'omi-manuscript-state-json-v1';
      scope: 'revision.snapshot.state';
    };
    signer: {
      agentId: string;
      displayName: string;
      identityProvider: 'ORCID';
      issuer: string;
      subject: string;
      orcid: string;
    };
    credential?: {
      credentialId: string;
      algorithm: 'ES256';
      issuerAttestationKeyId: string;
      issuerFingerprint?: string;
      pqPublicKey?: string;
    };
    signedAt: string;
  };
  credential: {
    credentialId: string;
    algorithm: 'ES256';
    publicKeySpki: string;
    issuerAttestation?: OmiCredentialIssuerAttestation;
  };
  evidence: {
    format: 'webauthn-assertion';
    pqSignature?: string;
    origin: string;
    rpId: string;
    nonce: string;
    challenge: string;
    authenticatorData: string;
    clientDataJSON: string;
    signature: string;
  };
  identityBinding: {
    provider: 'ORCID';
    issuer: string;
    subject: string;
    verification: 'server-authenticated-session' | 'issuer-attested-orcid-session';
  };
}

export interface AuthorSignatureStatus {
  timestampRequired: boolean;
  identity: {
    provider: 'ORCID';
    issuer: string;
    subject: string;
    orcid: string;
    displayName: string;
  };
  credentials: Array<{
    credentialId: string;
    algorithm: string;
    retired: boolean;
    hybrid: boolean;
    issuerAttestation?: OmiCredentialIssuerAttestation;
  }>;
}

export { getPublicationSignatures, importPublicationSignatures, savePublicationSignature } from './signatureStorage';
const NATIVE_SESSION_KEY = 'omi_native_session_token';

export async function getAuthorSignatureStatus(): Promise<AuthorSignatureStatus> {
  return requestJson<AuthorSignatureStatus>('/api/signatures/status');
}

export async function revokeSigningCredential(credentialId: string) {
  return requestJson('/api/signatures/credentials/revoke', { method: 'POST', body: JSON.stringify({ credentialId }) });
}

export async function registerAuthorSigningCredential(password: string, replaces?: string) {
  ensureWebAuthn();
  const start = await requestJson<{
    challenge: string;
    rpId: string;
    userId: string;
    userName: string;
  }>('/api/signatures/credentials/challenge', { method: 'POST' });

  const credential = await navigator.credentials.create({
    publicKey: {
      challenge: fromBase64Url(start.challenge),
      rp: { id: start.rpId, name: 'Open Manuscript Studio' },
      user: {
        id: copyToArrayBuffer(new TextEncoder().encode(start.userId)),
        name: start.userName,
        displayName: start.userName,
      },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
      authenticatorSelection: {
        residentKey: 'preferred',
        userVerification: 'required',
      },
      timeout: 60_000,
      attestation: 'none',
    },
  });

  if (!(credential instanceof PublicKeyCredential)) {
    throw new Error('No WebAuthn signing credential was created.');
  }
  const response = credential.response as AuthenticatorAttestationResponse;
  const getPublicKey = (response as AuthenticatorAttestationResponse & {
    getPublicKey?: () => ArrayBuffer | null;
  }).getPublicKey;
  const publicKey = getPublicKey?.call(response);
  if (!publicKey) {
    throw new Error('This browser cannot expose the registered WebAuthn public key.');
  }

  const { registerPqKey } = await import('./authorPqKey');
  const proof = await registerPqKey(credential.id, password, start.challenge, toBase64Url(publicKey));
  await requestJson('/api/signatures/credentials', {
    method: 'POST',
    body: JSON.stringify({
      challenge: start.challenge,
      credentialId: credential.id,
      publicKeySpki: toBase64Url(publicKey),
      clientDataJSON: toBase64Url(response.clientDataJSON),
      attestationObject: toBase64Url(response.attestationObject),
      ...proof, replaces,
      label: 'Open Manuscript Studio hybrid key',
    }),
  });
  return credential.id;
}

export async function signCurrentManuscriptRevision(
  manuscript: OmiManuscript,
  status: AuthorSignatureStatus,
  credentialId: string,
  password: string,
): Promise<OmiPublicationSignature> {
  ensureWebAuthn();
  const head = manuscript.revisionHistory.revisions.find(
    (revision) => revision.id === manuscript.headRevisionId,
  );
  if (!head) throw new Error('The current manuscript revision could not be found.');

  const author = manuscript.contributions
    .filter((contribution) => contribution.targetId === manuscript.id && contribution.roles.includes('author'))
    .map((contribution) => manuscript.agents.find((agent) => agent.id === contribution.agentId))
    .find((agent) => agent && normalizeOrcid(getExternalIdentifierValue(agent, 'orcid') ?? '') === normalizeOrcid(status.identity.orcid));
  if (!author) {
    throw new Error('The authenticated ORCID iD is not attached to an author of this manuscript.');
  }

  const signingCredential = status.credentials.find(c => c.credentialId === credentialId && c.hybrid && !c.retired);
  if (!signingCredential) {
    throw new Error('Register a signing credential before signing.');
  }

  const localDigest = createManuscriptStateDigest(head.snapshot.state, head.createdAt);
  const committed = await requestJson<{ stateDigest: string }>('/api/signatures/revisions/commit', {
    method: 'POST',
    body: JSON.stringify({
      manuscriptId: manuscript.id,
      revisionId: head.id,
      snapshotCreatedAt: head.createdAt,
      snapshotState: head.snapshot.state,
      signerAgentId: author.id,
    }),
  });
  if (committed.stateDigest.toLowerCase() !== localDigest.value.toLowerCase()) {
    throw new Error('The server committed a different manuscript state digest.');
  }

  const start = await requestJson<{
    challenge: string;
    rpId: string;
    payload: OmiPublicationSignature['payload'];
    nonce: string;
    credentialIds: string[];
  }>('/api/signatures/sign/challenge', {
    method: 'POST',
    body: JSON.stringify({
      manuscriptId: manuscript.id,
      revisionId: head.id,
      signerAgentId: author.id,
      credentialId: signingCredential.credentialId,
    }),
  });

  const p = start.payload;
  const signedInput = canonicalJson(p) + '\n' + start.nonce;
  if (p.version !== '0.3.0' || p.model !== 'OMI-PUBLICATION-SIGNATURE' ||
      start.credentialIds.length !== 1 || start.credentialIds[0] !== credentialId ||
      p.manuscriptId !== manuscript.id || p.revisionId !== head.id ||
      p.stateDigest.value !== localDigest.value || p.signer.agentId !== author.id ||
      p.signer.subject !== status.identity.subject || p.signer.issuer !== status.identity.issuer ||
      p.timestampRequired !== status.timestampRequired || p.credential?.credentialId !== credentialId ||
      !p.credential.pqPublicKey || await sha256Base64Url(new TextEncoder().encode(signedInput)) !== start.challenge)
    throw Error('Signing challenge does not match this revision and identity.');
  const { signWithPqKey } = await import('./authorPqKey');
  const pqSignature = await signWithPqKey(credentialId, password, p.credential.pqPublicKey, 'OMI-AUTHOR-1\n' + signedInput);
  const assertion = await navigator.credentials.get({
    publicKey: {
      challenge: fromBase64Url(start.challenge),
      rpId: start.rpId,
      allowCredentials: start.credentialIds.map((credentialId): PublicKeyCredentialDescriptor => ({
        type: 'public-key',
        id: fromBase64Url(credentialId),
      })),
      userVerification: 'required',
      timeout: 60_000,
    },
  });

  if (!(assertion instanceof PublicKeyCredential)) {
    throw new Error('The WebAuthn signing ceremony was cancelled.');
  }
  const response = assertion.response as AuthenticatorAssertionResponse;
  const result = await requestJson<{ signature: OmiPublicationSignature }>(
    '/api/signatures/sign',
    {
      method: 'POST',
      body: JSON.stringify({
        challenge: start.challenge,
        credentialId: assertion.id,
        clientDataJSON: toBase64Url(response.clientDataJSON),
        authenticatorData: toBase64Url(response.authenticatorData),
        signature: toBase64Url(response.signature),
        pqSignature,
      }),
    },
  );
  if (result.signature.evidence.challenge !== start.challenge ||
      !(await verifyPortablePublicationSignature(manuscript, result.signature)).valid)
    throw Error('Returned signature could not be verified.');
  // The working manuscript owns the evidence. A full/disabled legacy
  // cache must not discard a successfully committed signature.
  try { savePublicationSignature(result.signature); }
  catch { /* The caller attaches the verified signature to the document. */ }
  return result.signature;
}

function ensureWebAuthn(): void {
  if (!window.PublicKeyCredential || !navigator.credentials) {
    throw new Error('This browser does not support WebAuthn/passkey signing.');
  }
}

export async function requestJson<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  const native = isNativeRuntime();
  const token = native ? globalThis.localStorage?.getItem(NATIVE_SESSION_KEY) : null;
  const headers = new Headers(init.headers ?? {});
  headers.set('Accept', 'application/json');
  headers.set('Content-Type', 'application/json');
  if (native) {
    headers.set('X-OMI-Native-Client', '1');
    if (token) headers.set('Authorization', `Bearer ${token}`);
  }

  const baseUrl = native && !import.meta.env.DEV ? getStudioApiBaseUrl() : '';
  const response = await fetch(`${baseUrl}${path}`, {
    ...init,
    credentials: 'include',
    headers,
  });

  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    if (!response.ok) {
      throw new Error(`Request failed with HTTP ${response.status}.`);
    }
    throw new Error('Signature API returned a non-JSON response.');
  }

  const payload = await response.json() as {
    error?: { message?: string };
  } & T;
  if (!response.ok) throw new Error(payload.error?.message || `Request failed with HTTP ${response.status}.`);
  return payload;
}

function isNativeRuntime(): boolean {
  const location = globalThis.location;
  if (!location) return false;
  return location.protocol === 'tauri:' || location.hostname === 'tauri.localhost';
}

export function toBase64Url(value: ArrayBuffer): string {
  const bytes = new Uint8Array(value);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(value: string): ArrayBuffer {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  const binary = atob(padded);
  return copyToArrayBuffer(Uint8Array.from(binary, (character) => character.charCodeAt(0)));
}

function copyToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function normalizeOrcid(value: string): string {
  return value.trim().replace(/^https?:\/\/orcid\.org\//i, '').toUpperCase();
}
