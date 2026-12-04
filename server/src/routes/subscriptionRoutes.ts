import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
import { queryCentralEntitlement } from '../services/centralEntitlementClient.js';
import { z } from 'zod';
import { canRespondToInstitutionInvitation } from '../services/institutionInvitationPolicy.js';
import { requireSession, type AuthenticatedRequest } from '../middleware/requireSession.js';
import { identityPrisma } from '../lib/identityPrisma.js';
import { personalFeatures, resolveInstitutionalServiceAccess, subscriptionPlanCodes } from '../services/subscriptionPolicy.js';
import { renewalNotice, canRequestRenewal, renewalIntervals } from '../services/institutionRenewalPolicy.js';

export const subscriptionRouter = Router();
// Only the signed-in user's explicitly provisioned institutional services are returned.
// A self-created affiliation does not reveal the institution's subscription details.
subscriptionRouter.get('/me', requireSession, async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  const userId = (request as AuthenticatedRequest).authUserId;
  if (!userId) { response.sendStatus(401); return; }
  const user = await identityPrisma.user.findUnique({ where: { id: userId }, select: { status: true } });
  if (user?.status !== 'ACTIVE') { response.sendStatus(403); return; }
  const memberships = await identityPrisma.institutionMembership.findMany({ where: { userId, serviceGrant: { is: { enabled: true } } }, select: { institutionId: true, role: true, expiryEmailEnabled: true, institution: { select: { name: true, status: true, subscription: true, renewalRequest: true } } } });
  const now = new Date();
  response.json({ mode: 'advisory', centralObservationEnabled: env.OMI_CENTRAL_ENTITLEMENT_SHADOW_ENABLED, personal: { plan: 'personal', features: personalFeatures }, institutions: memberships.map(membership => ({ institutionId: membership.institutionId, name: membership.institution.name, planCode: membership.institution.subscription?.planCode ?? null, subscriptionStatus: membership.institution.subscription?.status ?? null, notice: renewalNotice(membership.institution.subscription, now), canRequestRenewal: canRequestRenewal({ accountActive: true, institutionActive: membership.institution.status === 'ACTIVE', explicitlyGranted: true, role: membership.role, subscription: membership.institution.subscription }, now), renewalRequest: membership.role === 'OWNER' ? membership.institution.renewalRequest : null, expiryEmailEnabled: membership.role === 'OWNER' ? membership.expiryEmailEnabled : false, canManageExpiryEmail: membership.role === 'OWNER' && membership.institution.status === 'ACTIVE', ...resolveInstitutionalServiceAccess({ accountActive: true, institutionActive: membership.institution.status === 'ACTIVE', explicitlyGranted: true, subscription: membership.institution.subscription }, now) })) });
});

// A separate explicit, read-only comparison. Never feed this result into local authorization.
subscriptionRouter.get('/institutions/:institutionId/central-observation', requireSession, async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  if (!env.OMI_CENTRAL_ENTITLEMENT_SHADOW_ENABLED) { response.sendStatus(404); return; }
  const userId = (request as AuthenticatedRequest).authUserId;
  if (!userId) { response.sendStatus(401); return; }
  const institutionId = z.string().uuid().safeParse(request.params.institutionId);
  if (!institutionId.success) { response.sendStatus(400); return; }
  // IDs come from authenticated server records; affiliation alone is insufficient.
  const row = await identityPrisma.institutionMembership.findFirst({
    where: { userId, institutionId: institutionId.data, user: { status: 'ACTIVE' }, institution: { status: 'ACTIVE' }, serviceGrant: { is: { enabled: true } } },
    select: { userId: true, institutionId: true },
  });
  if (!row) { response.sendStatus(403); return; }
  const result = await queryCentralEntitlement({
    origin: env.OMI_CENTRAL_ENTITLEMENT_ORIGIN,
    deploymentId: env.OMI_CENTRAL_ENTITLEMENT_DEPLOYMENT_ID,
    keyPath: env.OMI_CENTRAL_ENTITLEMENT_KEY_PATH,
  }, { subjectId: row.userId, institutionId: row.institutionId });
  response.json(result);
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

subscriptionRouter.post('/institutions/:institutionId/renewal-request', requireSession, async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  const userId = (request as AuthenticatedRequest).authUserId;
  if (!userId) { response.sendStatus(401); return; }
  const id = z.string().uuid().safeParse(request.params.institutionId);
  const input = z.object({ planCode: z.enum(subscriptionPlanCodes), billingInterval: z.enum(renewalIntervals) }).strict().safeParse(request.body);
  if (!id.success || !input.success) { response.sendStatus(400); return; }
  const institutionId = id.data;
  try {
    const result = await identityPrisma.$transaction(async tx => {
      const row = await tx.institutionMembership.findUnique({ where: { userId_institutionId: { userId, institutionId } }, select: { role: true, user: { select: { status: true } }, serviceGrant: { select: { enabled: true } }, institution: { select: { status: true, subscription: true, renewalRequest: true } } } });
      if (!row || !row.institution.subscription || !canRequestRenewal({ accountActive: row.user.status === 'ACTIVE', institutionActive: row.institution.status === 'ACTIVE', explicitlyGranted: row.serviceGrant?.enabled === true, role: row.role, subscription: row.institution.subscription }, new Date())) return 'denied' as const;
      const existing = row.institution.renewalRequest;
      const data = { ...input.data, subscriptionEndsAt: row.institution.subscription.endsAt };
      if (existing?.status === 'pending') {
        return existing.planCode === data.planCode && existing.billingInterval === data.billingInterval && existing.subscriptionEndsAt.getTime() === data.subscriptionEndsAt.getTime() ? 'duplicate' as const : 'conflict' as const;
      }
      const saved = await tx.institutionRenewalRequest.upsert({ where: { institutionId }, create: { institutionId, ...data }, update: { ...data, status: 'pending', id: randomUUID(), createdAt: new Date() } });
      await tx.adminAuditEvent.create({ data: { actorUserId: userId, institutionId, action: 'institution.subscription.renewal.request', targetType: 'institution_renewal_request', targetId: saved.id, details: { planCode: data.planCode, billingInterval: data.billingInterval, subscriptionEndsAt: data.subscriptionEndsAt.toISOString() } } });
      return 'created' as const;
    }, { isolationLevel: 'Serializable' });
    if (result === 'denied') { response.sendStatus(403); return; }
    if (result === 'conflict') { response.sendStatus(409); return; }
    response.status(result === 'created' ? 201 : 200).json({ result });
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && (error.code === 'P2034' || error.code === 'P2002')) { response.sendStatus(409); return; }
    throw error;
  }
});

subscriptionRouter.put('/institutions/:institutionId/expiry-email', requireSession, async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  const userId = (request as AuthenticatedRequest).authUserId;
  if (!userId) { response.sendStatus(401); return; }
  const id = z.string().uuid().safeParse(request.params.institutionId);
  const input = z.object({ enabled: z.boolean() }).strict().safeParse(request.body);
  if (!id.success || !input.success) { response.sendStatus(400); return; }
  const updated = await identityPrisma.institutionMembership.updateMany({
    where: { userId, institutionId: id.data, user: { status: 'ACTIVE' }, ...(input.data.enabled ? { role: 'OWNER', serviceGrant: { is: { enabled: true } }, institution: { status: 'ACTIVE' } } : {}) },
    data: { expiryEmailEnabled: input.data.enabled },
  });
  if (!updated.count) { response.sendStatus(403); return; }
  response.sendStatus(204);
});
