import { identityPrisma } from '../lib/identityPrisma.js';

export function findPdfMembership(userId: string, institutionId: string) {
  return identityPrisma.institutionMembership.findUnique({
    where: { userId_institutionId: { userId, institutionId } },
    select: {
      id: true, role: true, serviceGrant: { select: { enabled: true } }, user: { select: { status: true } },
      institution: { select: { status: true } },
    },
  });
}
