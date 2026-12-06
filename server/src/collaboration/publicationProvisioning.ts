import { prisma } from '../lib/prisma.js';
import { deriveVerifiedPublicationBaseline } from './publicationSemanticRuntime.js';
import { CollaborationTicketError } from '../services/collaborationTicketService.js';

/** Preparation only. No database mutation or transport activation. The
 * eventual atomic commit must compare the package checksum and membership
 * again inside the same transaction that creates the publication baseline. */
export async function preparePublicationProvisioning(userId: string, documentId: string) {
  const authorize = async () => {
    const member = await prisma.collaborationMember.findUnique({
      where: { documentId_userId: { documentId, userId } },
      select: { role: true, revokedAt: true, user: { select: { status: true } } },
    });
    if (!member || member.role !== 'OWNER' || member.revokedAt || member.user.status !== 'ACTIVE') {
      throw new CollaborationTicketError('Publication provisioning requires active ownership.', 'FORBIDDEN');
    }
  };
  await authorize();
  const source = await prisma.collaborativeDocumentPackage.findUnique({
    where: { documentId },
    select: { packageBytes: true, checksum: true },
  });
  if (!source) throw new CollaborationTicketError('Publication source is not available.', 'NOT_FOUND');
  const prepared = await deriveVerifiedPublicationBaseline(source.packageBytes, source.checksum, documentId);
  await authorize();
  const current = await prisma.collaborativeDocumentPackage.findUnique({
    where: { documentId }, select: { checksum: true },
  });
  if (!current || current.checksum !== prepared.packageDigest) {
    throw new Error('Publication source changed during validation.');
  }
  return {
    documentId, userId, revisionId: prepared.revisionId,
    packageDigest: prepared.packageDigest, baselineDigest: prepared.baselineDigest,
    readBytes: () => new Uint8Array(prepared.bytes),
    readStudyRoots: () => [...prepared.studyRoots],
  };
}
