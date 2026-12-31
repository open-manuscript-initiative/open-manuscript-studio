import { createHash, createPublicKey } from 'node:crypto';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { verifyRegistrationResponse } from '@simplewebauthn/server';
import { convertCOSEtoPKCS } from '@simplewebauthn/server/helpers';

export function issuerFingerprint(spki: string, pq?: string | null) {
  return createHash('sha256').update(pq ? 'OMI-ISSUER-1\n' + spki + '\n' + pq : Buffer.from(spki, 'base64url')).digest('hex');
}

export function verifyPq(publicKey: string, signature: string, message: string) {
  const pk = Buffer.from(publicKey, 'base64url'), sig = Buffer.from(signature, 'base64url');
  if (pk.toString('base64url') !== publicKey || sig.toString('base64url') !== signature ||
      pk.length !== ml_dsa65.lengths.publicKey || sig.length !== ml_dsa65.lengths.signature ||
      !ml_dsa65.verify(sig, Buffer.from(message), pk)) throw Error('Invalid ML-DSA-65 proof.');
}

export async function verifyRegistration(input: {
  credentialId: string; clientDataJSON: string; attestationObject: string; challenge: string;
  publicKeySpki: string; pqPublicKey: string; pqProof: string;
}, origin: string) {
  const { credentialId: id, clientDataJSON, attestationObject, challenge, pqPublicKey, publicKeySpki } = input;
  const result = await verifyRegistrationResponse({
    response: { id, rawId: id, type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON, attestationObject } },
    expectedChallenge: challenge, expectedOrigin: origin, expectedRPID: new URL(origin).hostname,
    requireUserVerification: true, requireUserPresence: true, supportedAlgorithmIDs: [-7],
  });
  const key = createPublicKey({ format: 'der', type: 'spki', key: Buffer.from(publicKeySpki, 'base64url') });
  const jwk = key.export({ format: 'jwk' });
  if (!result.verified || result.registrationInfo.credential.id !== id || jwk.crv !== 'P-256' || !jwk.x || !jwk.y ||
      key.export({ format: 'der', type: 'spki' }).toString('base64url') !== publicKeySpki ||
      !Buffer.concat([Buffer.of(4), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')])
        .equals(convertCOSEtoPKCS(result.registrationInfo.credential.publicKey))) throw Error('Signing credential mismatch.');
  verifyPq(pqPublicKey, input.pqProof, ['OMI-REGISTER-1', challenge, id, publicKeySpki, pqPublicKey].join('\n'));
}
