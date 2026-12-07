import { prisma } from '../lib/prisma.js';
import { readLayoutProjector } from '../collaboration/publicationSemanticRuntime.js';
import { publicationBaselineStore } from '../collaboration/publicationBaselineStore.js';
import { publicationRevisionAuthority } from '../collaboration/publicationUpdatePolicy.js';
import { CollaborationTicketError } from './collaborationTicketService.js';
import { CollaborationInvitationError } from './collaborationInvitationService.js';
import { readPublicationMemberEvidence } from './publicationAuthorityService.js';

interface LayoutWrite {
  revisionId: string;
  baselineDigest: string;
  stateVersion: number;
  command: unknown;
}
function conflict(): never {
  throw new CollaborationInvitationError(
    'The shared layout has changed. Reload the current revision.',
    'CONFLICT',
  );
}

export async function readLayoutSourcePackage(userId: string, documentId: string) {
  await readPublicationMemberEvidence(userId, documentId);
  const baseline = await prisma.collaborativePublicationBaseline.findUnique({
    where: { documentId }, select: { sourcePackage: true },
  });
  if (!baseline) throw new CollaborationTicketError('Publication revision is unavailable.', 'NOT_FOUND');
  // Pre-migration revisions can use the current package if its verified
  // revision and baseline digest still match at export.
  const source = baseline.sourcePackage ?? (await prisma.collaborativeDocumentPackage.findUnique({
    where: { documentId }, select: { packageBytes: true },
  }))?.packageBytes;
  if (!source) throw new CollaborationTicketError('Publication source is unavailable.', 'NOT_FOUND');
  await readPublicationMemberEvidence(userId, documentId);
  return Buffer.from(source).toString('base64');
}

export async function publicationLayoutIsCurrent(
  userId: string,
  documentId: string,
  version: number,
  digest: string,
) {
  await readPublicationMemberEvidence(userId, documentId);
  const row = await prisma.collaborativePublicationBaseline.findUnique({
    where: { documentId },
    select: { stateVersion: true, baselineDigest: true },
  });
  return row?.stateVersion === version && row.baselineDigest === digest;
}

export async function accessPublicationLayout(userId: string, documentId: string, write?: LayoutWrite) {
  const grant = await readPublicationMemberEvidence(userId, documentId);
  const loaded = await publicationBaselineStore.load(documentId);
  if (!loaded) throw new CollaborationTicketError('Publication baseline is not available.', 'NOT_FOUND');
  const authorityFor = (role: string) =>
    publicationRevisionAuthority(
      loaded,
      {
        ...grant,
        role,
        expiresAt: Date.now() + 60000,
      },
      userId,
    );
  const authority = authorityFor(grant.role);
  if (!authority || authority.baselineDigest !== loaded.baselineDigest) {
    throw new CollaborationTicketError('Publication editing access is required.', 'FORBIDDEN');
  }
  if (
    write &&
    (write.revisionId !== loaded.revisionId ||
      write.baselineDigest !== loaded.baselineDigest ||
      write.stateVersion !== loaded.stateVersion ||
      loaded.stateVersion >= 2147483647)
  )
    conflict();
  const project = await readLayoutProjector();
  const projected = project(loaded.bytes, authority, loaded.state, write?.command);
  if (write && !projected.state) throw new Error('Publication command produced no validated state.');
  // Validation can be expensive. Lock only for the final permission check and CAS.
  await prisma.$transaction(async (tx) => {
    const [member] = await tx.$queryRaw<
      Array<{ role: string; revoked_at: Date | null; status: string }>
    >`
      SELECT m.role::text AS role, m.revoked_at, u.status::text AS status
      FROM collaboration_members m JOIN users u ON u.id = m.user_id
      WHERE m.document_id = ${documentId} AND m.user_id = ${userId}::uuid FOR SHARE OF m, u
    `;
    if (!member || member.revoked_at || member.status !== 'ACTIVE' || !authorityFor(member.role)) {
      throw new CollaborationTicketError('Publication editing access is required.', 'FORBIDDEN');
    }
    if (write && projected.state) {
      const result = await tx.collaborativePublicationBaseline.updateMany({
        where: {
          documentId,
          revisionId: loaded.revisionId,
          baselineDigest: loaded.baselineDigest,
          schemaVersion: authority.schema,
          stateVersion: loaded.stateVersion,
        },
        data: { state: Buffer.from(projected.state), stateVersion: { increment: 1 } },
      });
      if (result.count !== 1) conflict();
    }
  });
  return {
    revisionId: loaded.revisionId,
    baselineDigest: loaded.baselineDigest,
    stateVersion: loaded.stateVersion + (write ? 1 : 0),
    layout: projected.layout,
  };
}
