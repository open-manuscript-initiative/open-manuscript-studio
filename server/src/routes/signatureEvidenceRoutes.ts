import { Router, type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { requireSession } from '../middleware/requireSession.js';
import { archiveSchema, baseSchema, inspectArchive } from '../signatures/archive.js';
import { cadesSchema, evidenceOptions, validateQualified } from '../signatures/qualified.js';
import { canonicalJson, type VerifiedSigningIdentity } from '../signatures/publicationSignatureCrypto.js';
import {
  automaticRenewalAvailable, claimManual, changeEvidence, disableSchedule, EvidenceConflict, evidenceFields,
  head, prepareExternal, releaseClaim, scheduleStatus, storedBase, type StoredProof,
} from '../signatures/storedEvidence.js';

type Identify = (cookie?: string, authorization?: string) => Promise<VerifiedSigningIdentity | null>;
const rate = () => rateLimit({ windowMs: 60000, limit: 12, standardHeaders: 'draft-8', legacyHeaders: false });
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const reference = z.object({ signatureId: z.string().uuid(), base: baseSchema, head: digest }).strict();
const updateSchema = reference.extend({ action: z.enum(['load', 'renew', 'attach', 'query', 'external']),
  cades: cadesSchema.optional(), response: z.string().regex(/^[A-Za-z0-9_-]{1,65536}$/).optional() });
const scheduleSchema = reference.extend({ action: z.enum(['status', 'enable', 'disable', 'institutional']) });

export function evidenceRoutes(identify: Identify) {
  const router = Router();
  router.get('/options', (_request, response) => {
    response.set('Cache-Control', 'no-store').json({ ...evidenceOptions(), automatic: automaticRenewalAvailable() });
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

  const handle = (schema: typeof updateSchema | typeof scheduleSchema): RequestHandler =>
    async (request, response) => {
      response.set('Cache-Control', 'no-store');
      const identity = await identify(request.headers.cookie, request.headers.authorization);
      if (!identity) { response.sendStatus(401); return; }
      const input = schema.safeParse(request.body);
      if (!input.success) { response.sendStatus(400); return; }
      const { signatureId, action, base, head: expected } = input.data;
      const cades = 'cades' in input.data ? input.data.cades : undefined;
      const token = 'response' in input.data ? input.data.response : undefined;
      if (!!cades !== (action === 'attach') || !!token !== (action === 'external')) { response.sendStatus(400); return; }
      const [row] = await prisma.$queryRaw<StoredProof[]>`
        SELECT ${evidenceFields} FROM publication_signature_evidence e WHERE id = ${signatureId}::uuid AND user_id = ${identity.userId}::uuid`;
      if (!row || row.signed_payload.signer?.subject !== identity.subject || row.signed_payload.signer.issuer !== identity.issuer) {
        response.sendStatus(404);
        return;
      }
      let claimed: StoredProof | undefined;
      try {
        if (canonicalJson(base) !== canonicalJson(storedBase(row))) throw new EvidenceConflict();
        if (action === 'status') { response.json(scheduleStatus(row, expected)); return; }
        if (action === 'disable') { response.json(scheduleStatus(await disableSchedule(row), expected)); return; }
        if (action === 'load') { response.json({ chain: row.archive_chain, cades: row.qualified_cades, receipt: row.publication_receipt }); return; }
        if (head(row.archive_chain, row.qualified_cades) !== expected) throw new EvidenceConflict();
        claimed = await claimManual(row);
        if (action === 'query') {
          const query = await prepareExternal(claimed);
          claimed = undefined;
          response.json({ query });
          return;
        }
        const saved = await changeEvidence(claimed, action, cades ?? token);
        claimed = undefined;
        response.json(action === 'enable' || action === 'institutional' ? scheduleStatus(saved, expected) :
          { chain: saved.archive_chain, cades: saved.qualified_cades, receipt: saved.publication_receipt });
      } catch (error) {
        if (claimed) await releaseClaim(claimed);
        response.status(error instanceof EvidenceConflict ? 409 : 400).json({ valid: false });
      }
    };
  router.post('/update', rate(), handle(updateSchema));
  router.post('/schedule', rateLimit({ windowMs: 60000, limit: 32, standardHeaders: 'draft-8', legacyHeaders: false }),
    handle(scheduleSchema));
  return router;
}
