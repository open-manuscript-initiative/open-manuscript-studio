import type { readInstitutionalPdfPolicy } from '../config/institutionalPdf.js';
import { institutionalAccess, institutionalPermit, personalAccess, type Approval } from '../contracts/privatePdf.js';
import type { findPdfMembership } from '../repositories/pdfMembership.js';

export function personalPdfAccess(env: NodeJS.ProcessEnv) {
  const enabled = env.DEPLOYMENT_MODE === 'personal' && env.STUDIO_PERSONAL_PDF_ENABLED === 'true';
  return (userId: string) => enabled
    ? personalAccess.parse({ protocol: 'omi-personal-pdf/1', mode: 'personal', userId })
    : null;
}

export function institutionalPdfAccess(policy: ReturnType<typeof readInstitutionalPdfPolicy>, lookup: typeof findPdfMembership) {
  return async (userId: string, data?: Approval) => {
    if (!policy || (data && (data.userId !== userId || data.origin !== policy.destination.origin ||
        data.region !== policy.destination.region))) return null;

    // Discovery is not authorization. Re-read the current membership on every issuance.
    const member = await lookup(userId, policy.institutionId);
    if (!member || !policy.allowsMember(member.id) || member.serviceGrant?.enabled === false ||
        !['OWNER', 'ADMIN', 'MEMBER'].includes(member.role) ||
        member.user.status !== 'ACTIVE' || member.institution.status !== 'ACTIVE') return null;
    if (!data) return institutionalAccess.parse({ ...policy.destination, userId });
    const permit = policy.issue(member.id, data.job, data.input, data.proof);
    return permit ? institutionalPermit.parse({ permit }) : null;
  };
}
