import { prisma } from '../lib/prisma.js';
import { publicationBaselineStore } from '../collaboration/publicationBaselineStore.js';
import { publicationRevisionAuthority } from '../collaboration/publicationUpdatePolicy.js';
import { CollaborationTicketError } from './collaborationTicketService.js';

const authorityTtlMs = 60_000;

export async function readPublicationMemberEvidence(userId: string, documentId: string) {
  const member = await prisma.collaborationMember.findUnique({
    where: { documentId_userId: { documentId, userId } },
    select: { role: true, revokedAt: true, user: { select: { status: true } } },
  });
  if (!member || member.revokedAt || member.user.status !== 'ACTIVE'
    || !['OWNER', 'EDITOR'].includes(member.role)) {
    throw new CollaborationTicketError('You do not have publication editing access.', 'FORBIDDEN');
  }
  return { principalId: userId, documentId, role: member.role, revoked: false };
}

/** Read-only bootstrap for an already provisioned baseline. This neither
 * creates a baseline nor grants WebSocket write privileges. The future
 * provisioning path must verify the authoritative revision semantics. */
export async function readPublicationAuthority(userId: string, documentId: string) {
  await readPublicationMemberEvidence(userId, documentId);
  const baseline = await publicationBaselineStore.load(documentId);
  const evidence = await readPublicationMemberEvidence(userId, documentId);
  if (!baseline) throw new CollaborationTicketError('Publication baseline is not available.', 'NOT_FOUND');
  const now = Date.now();
  const authority = publicationRevisionAuthority(baseline, {
    ...evidence, expiresAt: now + authorityTtlMs,
  }, userId, now);
  if (!authority || authority.baselineDigest !== baseline.baselineDigest) {
    throw new CollaborationTicketError('Publication authority is not available.', 'FORBIDDEN');
  }
  return { authority, baselineBase64: Buffer.from(baseline.bytes).toString('base64') };
}
