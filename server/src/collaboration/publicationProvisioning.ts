import { PublicationSourceConflict } from './publicationCanonicalBaseline.js';
import { prisma } from '../lib/prisma.js';
import { deriveVerifiedPublicationBaseline, initializeVerifiedPublicationState } from './publicationSemanticRuntime.js';
import { CollaborationTicketError } from '../services/collaborationTicketService.js';

async function requirePublicationOwner(userId: string, documentId: string) {
  const member = await prisma.collaborationMember.findUnique({
    where: { documentId_userId: { documentId, userId } },
    select: { role: true, revokedAt: true, user: { select: { status: true } } },
  });
  if (!member || member.role !== 'OWNER' || member.revokedAt || member.user.status !== 'ACTIVE') {
    throw new CollaborationTicketError('Publication provisioning requires active ownership.', 'FORBIDDEN');
  }
}

/** Recheck both the source checksum and active ownership before using this evidence. */
export async function preparePublicationProvisioning(userId: string, documentId: string) {
  await requirePublicationOwner(userId, documentId);
  const source = await prisma.collaborativeDocumentPackage.findUnique({
    where: { documentId },
    select: { packageBytes: true, checksum: true },
  });
  if (!source) throw new CollaborationTicketError('Publication source is not available.', 'NOT_FOUND');
  const prepared = await deriveVerifiedPublicationBaseline(source.packageBytes, source.checksum, documentId);
  await requirePublicationOwner(userId, documentId);
  const current = await prisma.collaborativeDocumentPackage.findUnique({
    where: { documentId }, select: { checksum: true },
  });
  if (!current || current.checksum !== prepared.packageDigest) {
    throw new PublicationSourceConflict('The shared revision changed. Review the current version and retry.');
  }
  return {
    documentId, userId, revisionId: prepared.revisionId,
    packageDigest: prepared.packageDigest, baselineDigest: prepared.baselineDigest,
    readSourcePackage: () => Buffer.from(source.packageBytes),
    readBytes: () => new Uint8Array(prepared.bytes),
    readStudyRoots: () => [...prepared.studyRoots],
  };
}

/** Internal provisioning boundary, not an HTTP endpoint. The initializer must
 * construct the Yjs state from the validated baseline, not request bytes.
 * Serializable isolation rejects conflicting database transactions; no retry
 * is performed with stale validation evidence. */
export async function provisionPublicationBaseline(
  userId: string,
  documentId: string,
): Promise<boolean> {
  const existing = await prisma.collaborativePublicationBaseline.findUnique({ where: { documentId }, select: { documentId: true } });
  if (existing) {
    await requirePublicationOwner(userId, documentId);
    return false;
  }
  const prepared = await preparePublicationProvisioning(userId, documentId);
  const bytes = prepared.readBytes();
  const roots = prepared.readStudyRoots();
  const state = await initializeVerifiedPublicationState(prepared.readBytes(), documentId, prepared.revisionId, prepared.readStudyRoots(), prepared.baselineDigest);
  if (!state.length || state.length > 8 * 1024 * 1024) throw new Error('Invalid initial publication state.');
  return prisma.$transaction(async tx => {
    // Lock the source and membership rows so concurrent replacement/revocation
    // cannot occur between revalidation and the insert. Lock user status too.
    const sources = await tx.$queryRaw<Array<{ checksum: string }>>`
      SELECT checksum FROM collaborative_document_packages
      WHERE document_id = ${documentId} FOR UPDATE
    `;
    if (sources.length !== 1 || sources[0]?.checksum !== prepared.packageDigest) {
      throw new PublicationSourceConflict('The shared revision changed. Review the current version and retry.');
    }
    const members = await tx.$queryRaw<Array<{ role: string; revoked_at: Date | null; status: string }>>`
      SELECT m.role::text AS role, m.revoked_at, u.status::text AS status
      FROM collaboration_members m JOIN users u ON u.id = m.user_id
      WHERE m.document_id = ${documentId} AND m.user_id = ${userId}::uuid
      FOR UPDATE OF m, u
    `;
    const member = members[0];
    if (members.length !== 1 || !member || member.role !== 'OWNER' || member.revoked_at || member.status !== 'ACTIVE') {
      throw new CollaborationTicketError('Publication provisioning requires active ownership.', 'FORBIDDEN');
    }
    const created = await tx.collaborativePublicationBaseline.createMany({
      data: [{ documentId, schemaVersion: 'omi:collaborative-publication:1',
        revisionId: prepared.revisionId, baselineBytes: Buffer.from(bytes), sourcePackage: prepared.readSourcePackage(),
        baselineDigest: prepared.baselineDigest, studyRoots: roots,
        state: Buffer.from(state), stateVersion: 0 }],
      skipDuplicates: true,
    });
    return created.count === 1;
  }, { isolationLevel: 'Serializable' });
}
