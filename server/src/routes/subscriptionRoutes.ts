import { Router } from 'express';
import { z } from 'zod';
import { canRespondToInstitutionInvitation } from '../services/institutionInvitationPolicy.js';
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

subscriptionRouter.get('/invitations', requireSession, async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  const userId = (request as AuthenticatedRequest).authUserId;
  if (!userId) { response.sendStatus(401); return; }
  const user = await identityPrisma.user.findUnique({ where: { id: userId }, select: { status: true } });
  if (user?.status !== 'ACTIVE') { response.sendStatus(403); return; }
  const query = z.object({ after: z.string().uuid().optional() }).strict().safeParse(request.query);
  if (!query.success) { response.sendStatus(400); return; }
  const rows = await identityPrisma.institutionServiceInvitation.findMany({
    where: { userId, status: 'pending', expiresAt: { gt: new Date() }, institution: { status: 'ACTIVE' }, ...(query.data.after ? { id: { gt: query.data.after } } : {}) },
    orderBy: { id: 'asc' }, take: 51,
    select: { id: true, expiresAt: true, institution: { select: { name: true } } },
  });
  response.json({ invitations: rows.slice(0, 50).map(row => ({ id: row.id, expiresAt: row.expiresAt, institutionName: row.institution.name })), nextCursor: rows.length > 50 ? rows[49]?.id ?? null : null });
});

subscriptionRouter.post('/invitations/:invitationId/respond', requireSession, async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  const userId = (request as AuthenticatedRequest).authUserId;
  if (!userId) { response.sendStatus(401); return; }
  const id = z.string().uuid().safeParse(request.params.invitationId);
  const input = z.object({ decision: z.enum(['accept', 'decline']) }).strict().safeParse(request.body);
  if (!id.success || !input.success) { response.sendStatus(400); return; }
  const now = new Date();
  const decision = input.data.decision;
  const changed = await identityPrisma.$transaction(async tx => {
    const invitation = await tx.institutionServiceInvitation.findFirst({ where: { id: id.data, userId }, select: { id: true, userId: true, institutionId: true, status: true, expiresAt: true, user: { select: { status: true } }, institution: { select: { status: true } } } });
    if (!invitation || !canRespondToInstitutionInvitation({ expectedUserId: userId, invitationUserId: invitation.userId, status: invitation.status, expiresAt: invitation.expiresAt, accountActive: invitation.user.status === 'ACTIVE', institutionActive: invitation.institution.status === 'ACTIVE' }, now)) return false;
    const update = await tx.institutionServiceInvitation.updateMany({ where: { id: invitation.id, userId, status: 'pending', expiresAt: { gt: now } }, data: { status: decision === 'accept' ? 'accepted' : 'declined' } });
    if (!update.count) return false;
    if (decision === 'accept') {
      // Do not change any existing role, default affiliation, or service grant.
      await tx.institutionMembership.upsert({ where: { userId_institutionId: { userId, institutionId: invitation.institutionId } }, create: { userId, institutionId: invitation.institutionId, role: 'MEMBER', isDefault: false }, update: {} });
    }
    await tx.adminAuditEvent.create({ data: { actorUserId: userId, institutionId: invitation.institutionId, action: decision === 'accept' ? 'institution.subscription.invitation.accept' : 'institution.subscription.invitation.decline', targetType: 'institution_service_invitation', targetId: invitation.id } });
    return true;
  }, { isolationLevel: 'Serializable' });
  if (!changed) { response.status(404).json({ error: { code: 'INVITATION_NOT_AVAILABLE' } }); return; }
  response.sendStatus(204);
});
