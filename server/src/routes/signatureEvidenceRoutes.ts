import { createHash } from 'node:crypto';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { requireSession } from '../middleware/requireSession.js';
import { archiveSchema, baseSchema, hash, inspectArchive, renewArchive, type ArchiveChain } from '../signatures/archive.js';
import { cadesSchema, evidenceOptions, validateQualified } from '../signatures/qualified.js';
import { canonicalJson, type OmiCredentialAttestation, type VerifiedSigningIdentity } from '../signatures/publicationSignatureCrypto.js';

type Identify = (cookie?: string, authorization?: string) => Promise<VerifiedSigningIdentity | null>;
const rate = () => rateLimit({ windowMs: 60000, limit: 12, standardHeaders: 'draft-8', legacyHeaders: false });
const origin = new URL(env.FRONTEND_ORIGIN).origin;
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const updateSchema = z.object({
  action: z.enum(['load', 'renew', 'attach']), signatureId: z.string().uuid(), base: baseSchema,
  head: digest, cades: cadesSchema.optional(),
}).strict();

interface StoredProof {
  signed_payload: { version: string; signer: { issuer: string; subject: string }; timestampRequired: boolean };
  credential_attestation: OmiCredentialAttestation;
  nonce: string; authenticator_data: string; client_data_json: string;
  state_digest: string; signature: string; pq_signature: string;
  timestamp_response: string | null; archive_chain: ArchiveChain; qualified_cades: string | null;
  signing_credential_id: string;
}

// Reconstruct the same canonical imprint for signatures already issued before
// preservation was enabled. Never use a caller-supplied imprint for issuance.
function storedBase(row: StoredProof) {
  const payload = row.signed_payload;
  const issuerAttestation = row.credential_attestation;
  if (payload.version !== '0.3.0' || issuerAttestation.issuerKey.issuer !== origin ||
      payload.timestampRequired !== !!row.timestamp_response) throw Error('Unsupported signing record.');
  const challenge = createHash('sha256').update(canonicalJson(payload) + '\n' + row.nonce).digest('base64url');
  const evidence = {
    format: 'webauthn-assertion', origin, rpId: new URL(origin).hostname, nonce: row.nonce, challenge,
    authenticatorData: row.authenticator_data, clientDataJSON: row.client_data_json,
    signature: row.signature, pqSignature: row.pq_signature,
  };
  return baseSchema.parse({
    digest: hash(canonicalJson({ payload, evidence, issuerAttestation })),
    revisionDigest: row.state_digest,
    ...(row.timestamp_response && { original: row.timestamp_response }),
  });
}

function head(chain: ArchiveChain, cades: string | null) {
  return hash(canonicalJson({ chain, cades }));
}

export function evidenceRoutes(identify: Identify) {
  const router = Router();
  router.get('/options', (_request, response) => {
    response.set('Cache-Control', 'no-store').json(evidenceOptions());
  });

  // Independent of the issuing database, including for imported files.
  router.post('/archive/verify', rate(), async (request, response) => {
    if (!process.env.OMI_TSA_CA_FILE) { response.status(503).json({ available: false }); return; }
    try {
      const input = z.object({ base: baseSchema, chain: archiveSchema, cadesDigest: digest.optional() }).strict().parse(request.body);
      if (!input.chain.length) throw Error('No renewal.');
      response.json(await inspectArchive(input.base, input.chain, input.cadesDigest));
    } catch { response.status(400).json({ valid: false }); }
  });

  router.post('/qualified/verify', requireSession, rate(), async (request, response) => {
    if (!evidenceOptions().validation) { response.status(503).json({ available: false }); return; }
    try {
      const input = z.object({ base: baseSchema, cades: cadesSchema }).strict().parse(request.body);
      response.json(await validateQualified(input.base, input.cades));
    } catch { response.status(400).json({ valid: false }); }
  });

  router.post('/update', rate(), async (request, response) => {
    response.set('Cache-Control', 'no-store');
    const identity = await identify(request.headers.cookie, request.headers.authorization);
    if (!identity) { response.sendStatus(401); return; }
    const input = updateSchema.safeParse(request.body);
    if (!input.success) { response.sendStatus(400); return; }
    const { signatureId, action, base, cades, head: expected } = input.data;
    const [row] = await prisma.$queryRaw<StoredProof[]>`
      SELECT signed_payload, credential_attestation, nonce, authenticator_data, client_data_json,
        state_digest, signature, pq_signature, timestamp_response, archive_chain, qualified_cades, signing_credential_id
      FROM publication_signature_evidence WHERE id = ${signatureId}::uuid AND user_id = ${identity.userId}::uuid`;
    if (!row || row.signed_payload.signer?.subject !== identity.subject || row.signed_payload.signer.issuer !== identity.issuer) {
      response.sendStatus(404);
      return;
    }
    try {
      const stored = storedBase(row);
      if (canonicalJson(base) !== canonicalJson(stored)) { response.sendStatus(409); return; }
      let chain = archiveSchema.parse(row.archive_chain);
      let qualified = row.qualified_cades;
      if (action === 'load') { response.json({ chain, cades: qualified }); return; }
      if (head(chain, qualified) !== expected) { response.sendStatus(409); return; }
      const issuerKeyId = row.credential_attestation.issuerKey.keyId;
      const activeKeys = () => prisma.$queryRaw<Array<{ id: string }>>`
        SELECT c.id FROM author_signing_credentials c JOIN signature_issuer_keys i
        ON i.issuer = ${origin} AND i.key_id = ${issuerKeyId}
        WHERE c.id = ${row.signing_credential_id}::uuid AND c.revoked_at IS NULL AND i.revoked_at IS NULL`;
      if (!(await activeKeys()).length) { response.sendStatus(409); return; }

      if (action === 'attach') {
        if (!cades || qualified || !evidenceOptions().validation) { response.sendStatus(409); return; }
        await validateQualified(stored, cades);
        qualified = cades;
      } else {
        if (cades || !evidenceOptions().renewal) { response.sendStatus(409); return; }
        const seal = qualified ? hash(Buffer.from(qualified, 'base64url')) : undefined;
        chain = (await renewArchive(stored, chain, seal)).chain;
      }
      // Never hold row locks across network calls. Recheck revocation and
      // compare both old values so two writers cannot fork a saved chain.
      const saved = await prisma.$transaction(async tx => {
        const keys = await tx.$queryRaw<Array<{id:string}>>`
          SELECT c.id FROM author_signing_credentials c JOIN signature_issuer_keys i
          ON i.issuer = ${origin} AND i.key_id = ${issuerKeyId}
          WHERE c.id = ${row.signing_credential_id}::uuid AND c.revoked_at IS NULL AND i.revoked_at IS NULL
          FOR SHARE OF c, i`;
        if (!keys.length) return 0;
        return tx.$executeRaw`UPDATE publication_signature_evidence SET
          archive_chain = ${JSON.stringify(chain)}::jsonb, qualified_cades = ${qualified}
          WHERE id = ${signatureId}::uuid AND user_id = ${identity.userId}::uuid
          AND archive_chain = ${JSON.stringify(row.archive_chain)}::jsonb
          AND qualified_cades IS NOT DISTINCT FROM ${row.qualified_cades}::text`;
      });
      if (!saved) { response.sendStatus(409); return; }
      response.json({ chain, cades: qualified });
    } catch { response.status(400).json({ valid: false }); }
  });
  return router;
}
