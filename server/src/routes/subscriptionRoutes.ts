import { Router } from 'express';
import { requireSession, type AuthenticatedRequest } from '../middleware/requireSession.js';
import { identityPrisma } from '../lib/identityPrisma.js';
import { personalFeatures, resolveInstitutionalServiceAccess } from '../services/subscriptionPolicy.js';

export const subscriptionRouter = Router();
// Only the signed-in user's explicitly provisioned institutional services are returned.
// A self-created affiliation does not reveal the institution's subscription details.
subscriptionRouter.get('/me', requireSession, async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  const userId = (request as AuthenticatedRequest).authUserId;
  if (!userId) { response.sendStatus(401); return; }
  const user = await identityPrisma.user.findUnique({ where: { id: userId }, select: { status: true } });
  if (user?.status !== 'ACTIVE') { response.sendStatus(403); return; }
  const memberships = await identityPrisma.institutionMembership.findMany({ where: { userId, serviceGrant: { is: { enabled: true } } }, select: { institutionId: true, institution: { select: { name: true, status: true, subscription: true } } } });
  const now = new Date();
  response.json({ mode: 'advisory', personal: { plan: 'personal', features: personalFeatures }, institutions: memberships.map(membership => ({ institutionId: membership.institutionId, name: membership.institution.name, planCode: membership.institution.subscription?.planCode ?? null, ...resolveInstitutionalServiceAccess({ accountActive: true, institutionActive: membership.institution.status === 'ACTIVE', explicitlyGranted: true, subscription: membership.institution.subscription }, now) })) });
});
