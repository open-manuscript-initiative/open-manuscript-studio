import { readOmiSessionCookie } from '../middleware/sessionCookie.js';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';

import { identityPrisma } from '../lib/identityPrisma.js';
import { institutionInvitationExpiry } from '../services/institutionInvitationPolicy.js';
import { renewalNotice } from '../services/institutionRenewalPolicy.js';
import { env } from '../config/env.js';
import { commercialAdminAllowed, requireCommercialAdminEnabled } from '../middleware/commercialAdminBoundary.js';
import { createSandboxPaymentAdapter, paymentOutcomes } from '../services/institutionPaymentPolicy.js';
import { randomBytes } from 'node:crypto';
import { applySandboxPaymentEvent } from '../services/institutionPaymentService.js';
import { draftPriceCatalogue, draftCatalogueVersion, draftBillingIntervals, draftPricedPlans, buildBillingDraft, isBillingDate } from '../services/institutionBillingPolicy.js';
import { isUsageMonth, usageMetrics, utcUsageMonth, summarizeUsage } from '../services/institutionUsagePolicy.js';
import { resolveInstitutionalServiceAccess, subscriptionPlanCodes, manualSubscriptionStatuses, canStartInstitutionTrial, institutionTrialWindow, trialDurationDays } from '../services/subscriptionPolicy.js';
import { getUserIdForSession } from '../services/authService.js';
import {
  createInstitutionApiCredential,
  getCentralAdminGrant,
  INSTITUTION_API_SCOPES,
  requireCentralAdmin,
  requireFederatedCentralAdminCandidate,
  revokeInstitutionApiCredential,
  writeAdminAuditEvent,
} from '../services/centralAdminService.js';

export const centralAdminRouter = Router();
const commercialAdminGuard = requireCommercialAdminEnabled(() => env.OMI_CENTRAL_SUBSCRIPTION_ADMIN_ENABLED);



const createInstitutionSchema = z.object({
  name: z.string().trim().min(1).max(300),
  rorId: z.string().trim().max(128).nullable().optional(),
});

const updateInstitutionSchema = z.object({
  name: z.string().trim().min(1).max(300).optional(),
  rorId: z.string().trim().max(128).nullable().optional(),
  status: z.enum(['ACTIVE', 'DISABLED']).optional(),
}).refine((value) => Object.keys(value).length > 0, {
  message: 'At least one institution field is required.',
});

const operatorSchema = z.object({
  email: z.string().trim().email(),
  role: z.enum(['ADMIN', 'OWNER']).default('ADMIN'),
});

const roleSchema = z.object({
  role: z.enum(['ADMIN', 'OWNER']),
});

const createInstitutionAdminSchema = z.object({
  email: z.string().trim().email(),
  role: z.enum(['ADMIN', 'OWNER']).default('ADMIN'),
});

const createCredentialSchema = z.object({
  label: z.string().trim().min(1).max(160),
  scopes: z.array(z.enum(INSTITUTION_API_SCOPES)).min(1),
  expiresInDays: z.number().int().positive().max(3650).optional(),
});

centralAdminRouter.get('/context', async (request, response) => {
  const userId = await currentUserId(request);
  if (!userId) {
    response.status(401).json({ error: { code: 'AUTHENTICATION_REQUIRED', message: 'Authentication is required.' } });
    return;
  }

  const grant = await getCentralAdminGrant(userId);
  response.status(200).json({
    centralAdmin: Boolean(grant),
    role: grant?.role ?? null,
    commercialAdminEnabled: commercialAdminAllowed(env.OMI_CENTRAL_SUBSCRIPTION_ADMIN_ENABLED, grant?.role),
  });
});

centralAdminRouter.get('/subscription-overview', commercialAdminGuard, async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  if (!await requireCentralActor(request, response, ['OWNER'])) return;
  const query = z.object({ after: z.string().uuid().optional() }).strict().safeParse(request.query);
  if (!query.success) { response.sendStatus(400); return; }
  const rows = await identityPrisma.institution.findMany({
    where: query.data.after ? { id: { gt: query.data.after } } : {},
    orderBy: { id: 'asc' }, take: 51,
    select: { id: true, name: true, status: true, subscription: true, trialStartedAt: true, renewalRequest: { select: { status: true } } },
  });
  const now = new Date();
  response.json({ rows: rows.slice(0,50).map(row => ({ institutionId: row.id, name: row.name, institutionActive: row.status === 'ACTIVE', planCode: row.subscription?.planCode ?? null, subscriptionStatus: row.subscription?.status ?? null, notice: renewalNotice(row.subscription, now), trialUsed: row.trialStartedAt !== null, renewalPending: row.renewalRequest?.status === 'pending' })), nextCursor: rows.length > 50 ? rows[49]?.id ?? null : null });
});

centralAdminRouter.get('/institutions', async (request, response) => {
  const actorUserId = await requireCentralActor(request, response);
  if (!actorUserId) return;

  const query = typeof request.query.q === 'string' ? request.query.q.trim() : '';
  const status = request.query.status === 'ACTIVE' || request.query.status === 'DISABLED'
    ? request.query.status
    : undefined;

  const institutions = await identityPrisma.institution.findMany({
    where: {
      ...(status ? { status } : {}),
      ...(query
        ? {
            OR: [
              { name: { contains: query, mode: 'insensitive' } },
              { rorId: { contains: query, mode: 'insensitive' } },
            ],
          }
        : {}),
    },
    include: {
      _count: { select: { memberships: true, apiCredentials: true } },
    },
    orderBy: [{ status: 'asc' }, { name: 'asc' }],
    take: 250,
  });

  response.status(200).json({
    institutions: institutions.map((institution) => ({
      id: institution.id,
      name: institution.name,
      rorId: institution.rorId,
      status: institution.status,
      memberCount: institution._count.memberships,
      apiCredentialCount: institution._count.apiCredentials,
      createdAt: institution.createdAt.toISOString(),
      updatedAt: institution.updatedAt.toISOString(),
    })),
  });
});

centralAdminRouter.post('/institutions', async (request, response) => {
  const actorUserId = await requireCentralActor(request, response);
  if (!actorUserId) return;

  try {
    const input = createInstitutionSchema.parse(request.body);
    const rorId = cleanNullable(input.rorId);
    if (rorId) {
      const duplicate = await identityPrisma.institution.findUnique({ where: { rorId } });
      if (duplicate) throw new Error('An institution with this ROR identifier already exists.');
    }

    const institution = await identityPrisma.institution.create({
      data: { name: input.name, rorId, status: 'ACTIVE' },
    });
    await audit(request, {
      actorUserId,
      institutionId: institution.id,
      action: 'central.institution.create',
      targetType: 'institution',
      targetId: institution.id,
      details: { name: institution.name, rorId: institution.rorId ?? null },
    });
    response.status(201).json({ institution: serializeInstitution(institution) });
  } catch (error) {
    response.status(400).json({ error: { code: 'INSTITUTION_CREATE_FAILED', message: errorMessage(error) } });
  }
});

centralAdminRouter.patch('/institutions/:institutionId', async (request, response) => {
  const actorUserId = await requireCentralActor(request, response);
  if (!actorUserId) return;

  try {
    const institutionId = z.string().uuid().parse(request.params.institutionId);
    const input = updateInstitutionSchema.parse(request.body);
    const institution = await identityPrisma.institution.update({
      where: { id: institutionId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.rorId !== undefined ? { rorId: cleanNullable(input.rorId) } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
      },
    });
    await audit(request, {
      actorUserId,
      institutionId,
      action: 'central.institution.update',
      targetType: 'institution',
      targetId: institutionId,
      details: {
        name: institution.name,
        rorId: institution.rorId ?? null,
        status: institution.status,
      },
    });
    response.status(200).json({ institution: serializeInstitution(institution) });
  } catch (error) {
    response.status(400).json({ error: { code: 'INSTITUTION_UPDATE_FAILED', message: errorMessage(error) } });
  }
});

centralAdminRouter.get('/operators', async (request, response) => {
  const actorUserId = await requireCentralActor(request, response, ['OWNER']);
  if (!actorUserId) return;

  const grants = await identityPrisma.centralAdminGrant.findMany({
    include: { user: true },
    orderBy: [{ role: 'desc' }, { createdAt: 'asc' }],
  });
  response.status(200).json({
    operators: grants.map((grant) => ({
      id: grant.id,
      userId: grant.userId,
      email: grant.user.email,
      fullName: grant.user.fullName,
      role: grant.role,
      createdAt: grant.createdAt.toISOString(),
    })),
  });
});

centralAdminRouter.post('/operators', async (request, response) => {
  const actorUserId = await requireCentralActor(request, response, ['OWNER']);
  if (!actorUserId) return;

  try {
    const input = operatorSchema.parse(request.body);
    const user = await identityPrisma.user.findUnique({ where: { email: input.email.toLowerCase() } });
    if (!user) throw new Error('Studio account not found.');
    await requireFederatedCentralAdminCandidate(user.id);

    const grant = await identityPrisma.centralAdminGrant.upsert({
      where: { userId: user.id },
      create: { userId: user.id, role: input.role, createdByUserId: actorUserId },
      update: { role: input.role },
      include: { user: true },
    });
    await audit(request, {
      actorUserId,
      action: 'central.operator.upsert',
      targetType: 'central_admin_grant',
      targetId: grant.id,
      details: { targetEmail: user.email, role: grant.role },
    });
    response.status(200).json({ operator: serializeOperator(grant) });
  } catch (error) {
    response.status(400).json({ error: { code: 'CENTRAL_OPERATOR_UPDATE_FAILED', message: errorMessage(error) } });
  }
});

centralAdminRouter.patch('/operators/:grantId', async (request, response) => {
  const actorUserId = await requireCentralActor(request, response, ['OWNER']);
  if (!actorUserId) return;

  try {
    const grantId = z.string().uuid().parse(request.params.grantId);
    const { role } = roleSchema.parse(request.body);
    const existing = await identityPrisma.centralAdminGrant.findUnique({ where: { id: grantId } });
    if (!existing) throw new Error('Central administrator not found.');
    if (existing.role === 'OWNER' && role !== 'OWNER') await ensureAnotherCentralOwner(existing.id);
    const updated = await identityPrisma.centralAdminGrant.update({
      where: { id: grantId },
      data: { role },
      include: { user: true },
    });
    await audit(request, {
      actorUserId,
      action: 'central.operator.role',
      targetType: 'central_admin_grant',
      targetId: grantId,
      details: { targetEmail: updated.user.email, role },
    });
    response.status(200).json({ operator: serializeOperator(updated) });
  } catch (error) {
    response.status(400).json({ error: { code: 'CENTRAL_OPERATOR_UPDATE_FAILED', message: errorMessage(error) } });
  }
});

centralAdminRouter.delete('/operators/:grantId', async (request, response) => {
  const actorUserId = await requireCentralActor(request, response, ['OWNER']);
  if (!actorUserId) return;

  try {
    const grantId = z.string().uuid().parse(request.params.grantId);
    const existing = await identityPrisma.centralAdminGrant.findUnique({
      where: { id: grantId },
      include: { user: true },
    });
    if (!existing) {
      response.status(204).end();
      return;
    }
    if (existing.role === 'OWNER') await ensureAnotherCentralOwner(existing.id);
    await identityPrisma.centralAdminGrant.delete({ where: { id: grantId } });
    await audit(request, {
      actorUserId,
      action: 'central.operator.remove',
      targetType: 'central_admin_grant',
      targetId: grantId,
      details: { targetEmail: existing.user.email },
    });
    response.status(204).end();
  } catch (error) {
    response.status(400).json({ error: { code: 'CENTRAL_OPERATOR_REMOVE_FAILED', message: errorMessage(error) } });
  }
});

centralAdminRouter.get('/institutions/:institutionId/admins', async (request, response) => {
  const actorUserId = await requireCentralActor(request, response);
  if (!actorUserId) return;

  try {
    const institutionId = z.string().uuid().parse(request.params.institutionId);
    const admins = await identityPrisma.institutionMembership.findMany({
      where: { institutionId, role: { in: ['ADMIN', 'OWNER'] } },
      include: { user: true, identity: true },
      orderBy: [{ role: 'desc' }, { createdAt: 'asc' }],
    });
    response.status(200).json({ admins: admins.map(serializeInstitutionAdmin) });
  } catch (error) {
    response.status(400).json({ error: { code: 'INSTITUTION_ADMINS_FAILED', message: errorMessage(error) } });
  }
});

centralAdminRouter.post('/institutions/:institutionId/admins', async (request, response) => {
  const actorUserId = await requireCentralActor(request, response);
  if (!actorUserId) return;

  try {
    const institutionId = z.string().uuid().parse(request.params.institutionId);
    const input = createInstitutionAdminSchema.parse(request.body);
    const institution = await identityPrisma.institution.findUnique({ where: { id: institutionId } });
    if (!institution) throw new Error('Institution not found.');
    const user = await identityPrisma.user.findUnique({ where: { email: input.email.toLowerCase() } });
    if (!user || user.status !== 'ACTIVE') throw new Error('Active Studio account not found.');

    const membership = await identityPrisma.institutionMembership.upsert({
      where: { userId_institutionId: { userId: user.id, institutionId } },
      create: {
        userId: user.id,
        institutionId,
        role: input.role,
        institutionalEmail: user.email,
        emailVerified: true,
      },
      update: { role: input.role },
      include: { user: true, identity: true },
    });
    await audit(request, {
      actorUserId,
      institutionId,
      action: 'central.institution_admin.upsert',
      targetType: 'institution_membership',
      targetId: membership.id,
      details: { targetEmail: user.email, role: membership.role },
    });
    response.status(200).json({ admin: serializeInstitutionAdmin(membership) });
  } catch (error) {
    response.status(400).json({ error: { code: 'INSTITUTION_ADMIN_UPDATE_FAILED', message: errorMessage(error) } });
  }
});

centralAdminRouter.patch('/institutions/:institutionId/admins/:membershipId', async (request, response) => {
  const actorUserId = await requireCentralActor(request, response);
  if (!actorUserId) return;

  try {
    const institutionId = z.string().uuid().parse(request.params.institutionId);
    const membershipId = z.string().uuid().parse(request.params.membershipId);
    const { role } = roleSchema.parse(request.body);
    const existing = await identityPrisma.institutionMembership.findFirst({ where: { id: membershipId, institutionId } });
    if (!existing) throw new Error('Institution administrator not found.');
    if (existing.role === 'OWNER' && role !== 'OWNER') await ensureAnotherInstitutionOwner(institutionId, existing.id);
    const membership = await identityPrisma.institutionMembership.update({
      where: { id: membershipId },
      data: { role },
      include: { user: true, identity: true },
    });
    await audit(request, {
      actorUserId,
      institutionId,
      action: 'central.institution_admin.role',
      targetType: 'institution_membership',
      targetId: membership.id,
      details: { targetEmail: membership.user.email, role },
    });
    response.status(200).json({ admin: serializeInstitutionAdmin(membership) });
  } catch (error) {
    response.status(400).json({ error: { code: 'INSTITUTION_ADMIN_UPDATE_FAILED', message: errorMessage(error) } });
  }
});

centralAdminRouter.delete('/institutions/:institutionId/admins/:membershipId', async (request, response) => {
  const actorUserId = await requireCentralActor(request, response);
  if (!actorUserId) return;

  try {
    const institutionId = z.string().uuid().parse(request.params.institutionId);
    const membershipId = z.string().uuid().parse(request.params.membershipId);
    const existing = await identityPrisma.institutionMembership.findFirst({
      where: { id: membershipId, institutionId },
      include: { user: true },
    });
    if (!existing) {
      response.status(204).end();
      return;
    }
    if (existing.role === 'OWNER') await ensureAnotherInstitutionOwner(institutionId, existing.id);
    await identityPrisma.institutionMembership.update({
      where: { id: membershipId },
      data: { role: 'MEMBER' },
    });
    await audit(request, {
      actorUserId,
      institutionId,
      action: 'central.institution_admin.remove',
      targetType: 'institution_membership',
      targetId: membershipId,
      details: { targetEmail: existing.user.email },
    });
    response.status(204).end();
  } catch (error) {
    response.status(400).json({ error: { code: 'INSTITUTION_ADMIN_REMOVE_FAILED', message: errorMessage(error) } });
  }
});

centralAdminRouter.get('/institutions/:institutionId/api-credentials', async (request, response) => {
  const actorUserId = await requireCentralActor(request, response);
  if (!actorUserId) return;

  try {
    const institutionId = z.string().uuid().parse(request.params.institutionId);
    const credentials = await identityPrisma.institutionApiCredential.findMany({
      where: { institutionId },
      orderBy: { createdAt: 'desc' },
    });
    response.status(200).json({ credentials: credentials.map(serializeCredential) });
  } catch (error) {
    response.status(400).json({ error: { code: 'API_CREDENTIAL_LIST_FAILED', message: errorMessage(error) } });
  }
});

centralAdminRouter.post('/institutions/:institutionId/api-credentials', async (request, response) => {
  const actorUserId = await requireCentralActor(request, response);
  if (!actorUserId) return;

  try {
    const institutionId = z.string().uuid().parse(request.params.institutionId);
    const input = createCredentialSchema.parse(request.body);
    const result = await createInstitutionApiCredential({
      institutionId,
      label: input.label,
      scopes: input.scopes,
      createdByUserId: actorUserId,
      ...(input.expiresInDays !== undefined ? { expiresInDays: input.expiresInDays } : {}),
    });
    await audit(request, {
      actorUserId,
      institutionId,
      action: 'central.api_credential.create',
      targetType: 'institution_api_credential',
      targetId: result.credential.id,
      details: {
        label: result.credential.label,
        scopes: result.credential.scopes.join(','),
        expiresAt: result.credential.expiresAt?.toISOString() ?? null,
      },
    });
    response.status(201).json({
      credential: serializeCredential(result.credential),
      token: result.token,
      tokenVisibleOnce: true,
    });
  } catch (error) {
    response.status(400).json({ error: { code: 'API_CREDENTIAL_CREATE_FAILED', message: errorMessage(error) } });
  }
});

centralAdminRouter.delete('/institutions/:institutionId/api-credentials/:credentialId', async (request, response) => {
  const actorUserId = await requireCentralActor(request, response);
  if (!actorUserId) return;

  try {
    const institutionId = z.string().uuid().parse(request.params.institutionId);
    const credentialId = z.string().uuid().parse(request.params.credentialId);
    const revoked = await revokeInstitutionApiCredential(credentialId, institutionId);
    if (revoked) {
      await audit(request, {
        actorUserId,
        institutionId,
        action: 'central.api_credential.revoke',
        targetType: 'institution_api_credential',
        targetId: credentialId,
      });
    }
    response.status(204).end();
  } catch (error) {
    response.status(400).json({ error: { code: 'API_CREDENTIAL_REVOKE_FAILED', message: errorMessage(error) } });
  }
});

// Manual pilot provisioning. Existing institutional administrators and API tokens
// cannot activate commercial service access. Subscription and audit writes are atomic.
const subscriptionInput = z.object({
  planCode: z.enum(subscriptionPlanCodes), status: z.enum(manualSubscriptionStatuses),
  startsAt: z.string().datetime({ offset: true }), endsAt: z.string().datetime({ offset: true }),
}).strict().refine(value => Date.parse(value.startsAt) < Date.parse(value.endsAt));
const serviceGrantInput = z.object({ enabled: z.boolean() }).strict();

// Aggregate metering is an owner-only diagnostic. No raw activity or actor IDs are exposed.
const usageMonthSchema = z.string().refine(isUsageMonth);
// Internal price planning only. No payment, invoices or entitlement mutations.
const billingProfileInput = z.object({
  legalName: z.string().trim().min(1).max(300),
  billingEmail: z.string().trim().email().max(320),
  countryCode: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/),
  postalCode: z.string().trim().min(1).max(32),
  city: z.string().trim().min(1).max(150),
  addressLine: z.string().trim().min(1).max(300),
  taxIdentifier: z.string().trim().min(1).max(100).nullable(),
}).strict();
centralAdminRouter.get('/institutions/:institutionId/billing', commercialAdminGuard, async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  if (!await requireCentralActor(request, response, ['OWNER'])) return;
  const id = z.string().uuid().safeParse(request.params.institutionId);
  if (!id.success) { response.sendStatus(400); return; }
  const row = await identityPrisma.institution.findUnique({ where: { id: id.data }, select: { billingProfile: true, billingDrafts: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 50 } } });
  if (!row) { response.sendStatus(404); return; }
  response.json({ mode: 'draft-only', catalogueVersion: draftCatalogueVersion, currency: 'EUR', catalogue: draftPriceCatalogue, profile: row.billingProfile, drafts: row.billingDrafts });
});

centralAdminRouter.put('/institutions/:institutionId/billing/profile', commercialAdminGuard, async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  const actorUserId = await requireCentralActor(request, response, ['OWNER']);
  if (!actorUserId) return;
  const id = z.string().uuid().safeParse(request.params.institutionId);
  const input = billingProfileInput.safeParse(request.body);
  if (!id.success || !input.success) { response.status(400).json({ error: { code: 'INVALID_BILLING_PROFILE' } }); return; }
  const institutionId = id.data;
  const profile = await identityPrisma.$transaction(async tx => {
    if (!await tx.institution.findUnique({ where: { id: institutionId }, select: { id: true } })) return null;
    const value = await tx.institutionBillingProfile.upsert({ where: { institutionId }, create: { institutionId, ...input.data }, update: input.data });
    await tx.adminAuditEvent.create({ data: { actorUserId, institutionId, action: 'central.billing.profile.save', targetType: 'institution_billing_profile', targetId: institutionId } });
    return value;
  });
  if (!profile) { response.sendStatus(404); return; }
  response.json({ profile });
});

centralAdminRouter.delete('/institutions/:institutionId/billing/profile', commercialAdminGuard, async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  const actorUserId = await requireCentralActor(request, response, ['OWNER']);
  if (!actorUserId) return;
  const id = z.string().uuid().safeParse(request.params.institutionId);
  if (!id.success) { response.sendStatus(400); return; }
  const institutionId = id.data;
  await identityPrisma.$transaction(async tx => {
    const deleted = await tx.institutionBillingProfile.deleteMany({ where: { institutionId } });
    if (deleted.count) await tx.adminAuditEvent.create({ data: { actorUserId, institutionId, action: 'central.billing.profile.delete', targetType: 'institution_billing_profile', targetId: institutionId } });
  });
  response.sendStatus(204);
});

centralAdminRouter.post('/institutions/:institutionId/billing/drafts', commercialAdminGuard, async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  const actorUserId = await requireCentralActor(request, response, ['OWNER']);
  if (!actorUserId) return;
  const id = z.string().uuid().safeParse(request.params.institutionId);
  const input = z.object({ planCode: z.enum(draftPricedPlans), billingInterval: z.enum(draftBillingIntervals), periodStart: z.string().refine(isBillingDate) }).strict().safeParse(request.body);
  if (!id.success || !input.success) { response.status(400).json({ error: { code: 'INVALID_BILLING_DRAFT' } }); return; }
  const institutionId = id.data;
  const data = buildBillingDraft(input.data);
  if (!data) { response.sendStatus(400); return; }
  // Draft creation is idempotent for a plan, interval, start and catalogue version.
  // A concurrent duplicate cannot create another draft or audit event.
  try {
    const result = await identityPrisma.$transaction(async tx => {
      const institution = await tx.institution.findUnique({ where: { id: institutionId }, select: { status: true, billingProfile: { select: { institutionId: true } } } });
      if (institution?.status !== 'ACTIVE' || !institution.billingProfile) return null;
      const where = { institutionId_planCode_billingInterval_periodStart_catalogueVersion: { institutionId, planCode: data.planCode, billingInterval: data.billingInterval, periodStart: data.periodStart, catalogueVersion: data.catalogueVersion } };
      const existing = await tx.institutionBillingDraft.findUnique({ where });
      if (existing) return { draft: existing, created: false };
      const draft = await tx.institutionBillingDraft.create({ data: { institutionId, ...data } });
      await tx.adminAuditEvent.create({ data: { actorUserId, institutionId, action: 'central.billing.draft.create', targetType: 'institution_billing_draft', targetId: draft.id } });
      return { draft, created: true };
    }, { isolationLevel: 'Serializable' });
    if (!result) { response.status(409).json({ error: { code: 'BILLING_PROFILE_REQUIRED' } }); return; }
    response.status(result.created ? 201 : 200).json({ draft: result.draft });
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && (error.code === 'P2034' || error.code === 'P2002')) {
      response.status(409).json({ error: { code: 'BILLING_DRAFT_CONFLICT' } }); return;
    }
    throw error;
  }
});

// Only a process-local synthetic signer. Never reuse this key or adapter for real payments.
// No public webhook and no client-supplied payment amount, signature or provider identity.
const sandboxPaymentAdapter = createSandboxPaymentAdapter(randomBytes(32));
centralAdminRouter.get('/institutions/:institutionId/billing/drafts/:draftId/sandbox-payment', commercialAdminGuard, async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  if (!await requireCentralActor(request, response, ['OWNER'])) return;
  if (!env.OMI_PAYMENT_SANDBOX_ENABLED) { response.sendStatus(404); return; }
  const ids = z.object({ institutionId: z.string().uuid(), draftId: z.string().uuid() }).safeParse(request.params);
  if (!ids.success) { response.sendStatus(400); return; }
  const draft = await identityPrisma.institutionBillingDraft.findFirst({ where: { id: ids.data.draftId, institutionId: ids.data.institutionId }, select: { sandboxPayment: { include: { events: { orderBy: { createdAt: 'asc' }, take: 10, select: { id: true, outcome: true, createdAt: true } } } } } });
  if (!draft) { response.sendStatus(404); return; }
  response.json({ mode: 'sandbox-only', payment: draft.sandboxPayment });
});

centralAdminRouter.post('/institutions/:institutionId/billing/drafts/:draftId/sandbox-payment', commercialAdminGuard, async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  const actorUserId = await requireCentralActor(request, response, ['OWNER']);
  if (!actorUserId) return;
  if (!env.OMI_PAYMENT_SANDBOX_ENABLED) { response.sendStatus(404); return; }
  const ids = z.object({ institutionId: z.string().uuid(), draftId: z.string().uuid() }).safeParse(request.params);
  if (!ids.success || !z.object({}).strict().safeParse(request.body ?? {}).success) { response.sendStatus(400); return; }
  const { institutionId, draftId } = ids.data;
  try {
    const result = await identityPrisma.$transaction(async tx => {
      const draft = await tx.institutionBillingDraft.findFirst({ where: { id: draftId, institutionId, institution: { status: 'ACTIVE', billingProfile: { isNot: null } } }, select: { id: true, amountMinor: true, currency: true, sandboxPayment: true } });
      if (!draft) return null;
      if (draft.sandboxPayment) return { payment: draft.sandboxPayment, created: false };
      const payment = await tx.institutionSandboxPayment.create({ data: { draftId, amountMinor: draft.amountMinor, currency: draft.currency } });
      await tx.adminAuditEvent.create({ data: { actorUserId, institutionId, action: 'central.billing.sandbox_payment.create', targetType: 'institution_sandbox_payment', targetId: payment.id } });
      return { payment, created: true };
    }, { isolationLevel: 'Serializable' });
    if (!result) { response.sendStatus(404); return; }
    response.status(result.created ? 201 : 200).json({ mode: 'sandbox-only', payment: result.payment });
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && (error.code === 'P2034' || error.code === 'P2002')) { response.sendStatus(409); return; }
    throw error;
  }
});

centralAdminRouter.post('/institutions/:institutionId/billing/drafts/:draftId/sandbox-payment/simulate', commercialAdminGuard, async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  const actorUserId = await requireCentralActor(request, response, ['OWNER']);
  if (!actorUserId) return;
  if (!env.OMI_PAYMENT_SANDBOX_ENABLED) { response.sendStatus(404); return; }
  const ids = z.object({ institutionId: z.string().uuid(), draftId: z.string().uuid() }).safeParse(request.params);
  const input = z.object({ outcome: z.enum(paymentOutcomes) }).strict().safeParse(request.body);
  if (!ids.success || !input.success) { response.sendStatus(400); return; }
  const { institutionId, draftId } = ids.data;
  const payment = await identityPrisma.institutionSandboxPayment.findFirst({ where: { draftId, draft: { institutionId } } });
  if (!payment || payment.currency !== 'EUR') { response.sendStatus(404); return; }
  const envelope = sandboxPaymentAdapter.simulate({ paymentId: payment.id, amountMinor: payment.amountMinor, currency: 'EUR', outcome: input.data.outcome });
  const verified = sandboxPaymentAdapter.verify(envelope);
  if (!verified) { response.sendStatus(500); return; }
  try {
    const result = await applySandboxPaymentEvent({ actorUserId, institutionId, draftId, event: verified });
    if (result === 'missing') { response.sendStatus(404); return; }
    if (result === 'conflict') { response.sendStatus(409); return; }
    response.json({ mode: 'sandbox-only', result });
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && (error.code === 'P2034' || error.code === 'P2002')) { response.sendStatus(409); return; }
    throw error;
  }
});

centralAdminRouter.get('/institutions/:institutionId/service-usage', commercialAdminGuard, async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  if (!await requireCentralActor(request, response, ['OWNER'])) return;
  const id = z.string().uuid().safeParse(request.params.institutionId);
  const query = z.object({ month: usageMonthSchema.optional() }).strict().safeParse(request.query);
  if (!id.success || !query.success) { response.sendStatus(400); return; }
  const month = query.data.month ?? utcUsageMonth(new Date());
  const institution = await identityPrisma.institution.findUnique({ where: { id: id.data }, select: { id: true, monthlyServiceUsage: { where: { month } } } });
  if (!institution) { response.sendStatus(404); return; }
  response.json({ month, meteringEnabled: env.OMI_INSTITUTION_SUBSCRIPTION_SHADOW && env.OMI_INSTITUTION_USAGE_METERING, mode: 'advisory', metrics: usageMetrics.map(metric => summarizeUsage(metric, institution.monthlyServiceUsage.find(row => row.metric === metric))) });
});

centralAdminRouter.put('/institutions/:institutionId/service-usage/limit', commercialAdminGuard, async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  const actorUserId = await requireCentralActor(request, response, ['OWNER']);
  if (!actorUserId) return;
  const id = z.string().uuid().safeParse(request.params.institutionId);
  const input = z.object({ month: usageMonthSchema, metric: z.enum(usageMetrics), limit: z.number().int().min(0).max(1000000000).nullable() }).strict().safeParse(request.body);
  if (!id.success || !input.success || input.data.month < utcUsageMonth(new Date())) { response.sendStatus(400); return; }
  const institutionId = id.data;
  const { month, metric, limit } = input.data;
  const changed = await identityPrisma.$transaction(async tx => {
    const institution = await tx.institution.findUnique({ where: { id: institutionId }, select: { id: true } });
    if (!institution) return false;
    // The conflict update changes only the limit, never resets concurrent counters.
    await tx.$executeRaw`INSERT INTO institution_monthly_service_usage (institution_id, month, metric, advisory_limit)
      VALUES (${institutionId}::uuid, ${month}, ${metric}, ${limit}::integer)
      ON CONFLICT (institution_id, month, metric) DO UPDATE SET advisory_limit = EXCLUDED.advisory_limit`;
    await tx.adminAuditEvent.create({ data: { actorUserId, institutionId, action: 'central.subscription.usage_limit', targetType: 'institution_monthly_service_usage', targetId: institutionId, details: { month, metric, limit } } });
    return true;
  });
  if (!changed) { response.sendStatus(404); return; }
  response.sendStatus(204);
});

// Requests are non-binding expressions of interest, never payment or subscription activation.
centralAdminRouter.get('/institutions/:institutionId/renewal-request', commercialAdminGuard, async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  if (!await requireCentralActor(request, response, ['OWNER'])) return;
  const id = z.string().uuid().safeParse(request.params.institutionId);
  if (!id.success) { response.sendStatus(400); return; }
  const institution = await identityPrisma.institution.findUnique({ where: { id: id.data }, select: { renewalRequest: true } });
  if (!institution) { response.sendStatus(404); return; }
  response.json({ request: institution.renewalRequest });
});

centralAdminRouter.post('/institutions/:institutionId/renewal-request/close', commercialAdminGuard, async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  const actorUserId = await requireCentralActor(request, response, ['OWNER']);
  if (!actorUserId) return;
  const id = z.string().uuid().safeParse(request.params.institutionId);
  const input = z.object({ requestId: z.string().uuid(), status: z.enum(['handled','declined']) }).strict().safeParse(request.body);
  if (!id.success || !input.success) { response.sendStatus(400); return; }
  const institutionId = id.data;
  const { requestId, status } = input.data;
  const changed = await identityPrisma.$transaction(async tx => {
    const update = await tx.institutionRenewalRequest.updateMany({ where: { institutionId, id: requestId, status: 'pending' }, data: { status } });
    if (!update.count) return false;
    await tx.adminAuditEvent.create({ data: { actorUserId, institutionId, action: 'central.subscription.renewal.close', targetType: 'institution_renewal_request', targetId: requestId, details: { status } } });
    return true;
  });
  if (!changed) { response.sendStatus(409); return; }
  response.sendStatus(204);
});

centralAdminRouter.get('/institutions/:institutionId/subscription', commercialAdminGuard, async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  if (!await requireCentralActor(request, response, ['OWNER'])) return;
  const id = z.string().uuid().safeParse(request.params.institutionId);
  if (!id.success) { response.sendStatus(400); return; }
  const row = await identityPrisma.institution.findUnique({ where: { id: id.data }, select: { status: true, subscription: true, trialStartedAt: true, trialEndsAt: true, memberships: { where: { serviceGrant: { isNot: null } }, select: { id: true, serviceGrant: true }, take: 1000, orderBy: { id: 'asc' } } } });
  if (!row) { response.sendStatus(404); return; }
  response.json({ subscription: row.subscription, grants: row.memberships, trial: { available: canStartInstitutionTrial({ institutionActive: row.status === 'ACTIVE', trialStartedAt: row.trialStartedAt, hasSubscription: row.subscription !== null }), startedAt: row.trialStartedAt, endsAt: row.trialEndsAt, durationDays: trialDurationDays } });
});

// Separate bounded search includes members without grants. Affiliation alone is not consent or approval.
centralAdminRouter.get('/institutions/:institutionId/service-members', commercialAdminGuard, async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  if (!await requireCentralActor(request, response, ['OWNER'])) return;
  const id = z.string().uuid().safeParse(request.params.institutionId);
  const query = z.object({ q: z.string().trim().max(200).optional(), after: z.string().uuid().optional() }).strict().safeParse(request.query);
  if (!id.success || !query.success) { response.status(400).json({ error: { code: 'INVALID_SERVICE_MEMBER_QUERY' } }); return; }
  const institutionId = id.data;
  const institution = await identityPrisma.institution.findUnique({ where: { id: institutionId }, select: { status: true, subscription: true } });
  if (!institution) { response.sendStatus(404); return; }
  const { q, after } = query.data;
  const rows = await identityPrisma.institutionMembership.findMany({
    where: { institutionId, ...(after ? { id: { gt: after } } : {}), ...(q ? { user: { OR: [{ fullName: { contains: q, mode: 'insensitive' } }, { email: { contains: q, mode: 'insensitive' } }] } } : {}) },
    orderBy: { id: 'asc' }, take: 51,
    select: { id: true, role: true, user: { select: { fullName: true, email: true, status: true } }, serviceGrant: { select: { enabled: true } } },
  });
  const now = new Date();
  const members = rows.slice(0, 50).map(row => {
    const enabled = row.serviceGrant?.enabled === true;
    const accountActive = row.user.status === 'ACTIVE';
    const access = resolveInstitutionalServiceAccess({ accountActive, institutionActive: institution.status === 'ACTIVE', explicitlyGranted: enabled, subscription: institution.subscription }, now);
    return { membershipId: row.id, fullName: row.user.fullName, email: row.user.email, role: row.role, accountActive, enabled, eligible: access.eligible };
  });
  response.json({ members, nextCursor: rows.length > 50 ? (rows[49]?.id ?? null) : null });
});

// Invitations are bound to an existing account ID, never a transferable bearer token.
centralAdminRouter.get('/institutions/:institutionId/service-invitations', commercialAdminGuard, async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  if (!await requireCentralActor(request, response, ['OWNER'])) return;
  const id = z.string().uuid().safeParse(request.params.institutionId);
  const query = z.object({ after: z.string().uuid().optional() }).strict().safeParse(request.query);
  if (!id.success || !query.success) { response.sendStatus(400); return; }
  const now = new Date();
  const rows = await identityPrisma.institutionServiceInvitation.findMany({
    where: { institutionId: id.data, status: 'pending', expiresAt: { gt: now }, ...(query.data.after ? { id: { gt: query.data.after } } : {}) },
    orderBy: { id: 'asc' }, take: 51,
    select: { id: true, expiresAt: true, user: { select: { email: true, fullName: true } } },
  });
  response.json({ invitations: rows.slice(0, 50).map(row => ({ id: row.id, expiresAt: row.expiresAt, email: row.user.email, fullName: row.user.fullName })), nextCursor: rows.length > 50 ? rows[49]?.id ?? null : null });
});

centralAdminRouter.post('/institutions/:institutionId/service-invitations', commercialAdminGuard, async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  const actorUserId = await requireCentralActor(request, response, ['OWNER']);
  if (!actorUserId) return;
  const id = z.string().uuid().safeParse(request.params.institutionId);
  const input = z.object({ email: z.string().trim().email().max(320) }).strict().safeParse(request.body);
  if (!id.success || !input.success) { response.sendStatus(400); return; }
  const institutionId = id.data;
  const email = input.data.email.toLowerCase();
  const now = new Date();
  const created = await identityPrisma.$transaction(async tx => {
    const institution = await tx.institution.findUnique({ where: { id: institutionId }, select: { status: true } });
    const target = await tx.user.findUnique({ where: { email }, select: { id: true, status: true } });
    if (institution?.status !== 'ACTIVE' || target?.status !== 'ACTIVE') return null;
    const membership = await tx.institutionMembership.findUnique({ where: { userId_institutionId: { userId: target.id, institutionId } }, select: { id: true } });
    if (membership) return null;
    const existing = await tx.institutionServiceInvitation.findFirst({ where: { institutionId, userId: target.id, status: 'pending', expiresAt: { gt: now } }, select: { id: true } });
    if (existing) return null;
    const invitation = await tx.institutionServiceInvitation.create({ data: { institutionId, userId: target.id, expiresAt: institutionInvitationExpiry(now) }, select: { id: true, expiresAt: true } });
    await tx.adminAuditEvent.create({ data: { actorUserId, institutionId, action: 'central.subscription.invitation.create', targetType: 'institution_service_invitation', targetId: invitation.id } });
    return invitation;
  }, { isolationLevel: 'Serializable' });
  if (!created) { response.status(409).json({ error: { code: 'INVITATION_NOT_AVAILABLE' } }); return; }
  response.status(201).json({ invitation: created });
});

centralAdminRouter.delete('/institutions/:institutionId/service-invitations/:invitationId', commercialAdminGuard, async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  const actorUserId = await requireCentralActor(request, response, ['OWNER']);
  if (!actorUserId) return;
  const input = z.object({ institutionId: z.string().uuid(), invitationId: z.string().uuid() }).safeParse(request.params);
  if (!input.success) { response.sendStatus(400); return; }
  const { institutionId, invitationId } = input.data;
  const changed = await identityPrisma.$transaction(async tx => {
    const update = await tx.institutionServiceInvitation.updateMany({ where: { id: invitationId, institutionId, status: 'pending' }, data: { status: 'revoked' } });
    if (!update.count) return false;
    await tx.adminAuditEvent.create({ data: { actorUserId, institutionId, action: 'central.subscription.invitation.revoke', targetType: 'institution_service_invitation', targetId: invitationId } });
    return true;
  });
  if (!changed) { response.sendStatus(404); return; }
  response.sendStatus(204);
});

// The only route that can create a trial. The institution marker survives plan changes.
centralAdminRouter.post('/institutions/:institutionId/trial', commercialAdminGuard, async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  const actorUserId = await requireCentralActor(request, response, ['OWNER']);
  if (!actorUserId) return;
  const id = z.string().uuid().safeParse(request.params.institutionId);
  const input = z.object({ planCode: z.enum(subscriptionPlanCodes) }).strict().safeParse(request.body);
  if (!id.success || !input.success) { response.sendStatus(400); return; }
  const institutionId = id.data;
  const planCode = input.data.planCode;
  const { startsAt, endsAt } = institutionTrialWindow(new Date());
  try {
    const result = await identityPrisma.$transaction(async tx => {
      const row = await tx.institution.findUnique({ where: { id: institutionId }, select: { status: true, trialStartedAt: true, subscription: { select: { institutionId: true } } } });
      if (!row || !canStartInstitutionTrial({ institutionActive: row.status === 'ACTIVE', trialStartedAt: row.trialStartedAt, hasSubscription: row.subscription !== null })) return null;
      const claimed = await tx.institution.updateMany({ where: { id: institutionId, status: 'ACTIVE', trialStartedAt: null, trialEndsAt: null }, data: { trialStartedAt: startsAt, trialEndsAt: endsAt } });
      if (claimed.count !== 1) return null;
      const subscription = await tx.institutionSubscription.create({ data: { institutionId, planCode, status: 'trial', startsAt, endsAt } });
      await tx.adminAuditEvent.create({ data: { actorUserId, institutionId, action: 'central.subscription.trial.start', targetType: 'institution_subscription', targetId: institutionId, details: { planCode, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() } } });
      return subscription;
    }, { isolationLevel: 'Serializable' });
    if (!result) { response.status(409).json({ error: { code: 'TRIAL_NOT_AVAILABLE' } }); return; }
    response.status(201).json({ subscription: result });
  } catch (error) {
    // Concurrent first activation or plan creation: never retry by overwriting a subscription.
    if (error && typeof error === 'object' && 'code' in error && (error.code === 'P2034' || error.code === 'P2002')) {
      response.status(409).json({ error: { code: 'TRIAL_NOT_AVAILABLE' } }); return;
    }
    throw error;
  }
});

centralAdminRouter.put('/institutions/:institutionId/subscription', commercialAdminGuard, async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  const actorUserId = await requireCentralActor(request, response, ['OWNER']);
  if (!actorUserId) return;
  const id = z.string().uuid().safeParse(request.params.institutionId);
  const input = subscriptionInput.safeParse(request.body);
  if (!id.success || !input.success) { response.status(400).json({ error: { code: 'INVALID_SUBSCRIPTION' } }); return; }
  const institutionId = id.data;
  const data = { planCode: input.data.planCode, status: input.data.status, startsAt: new Date(input.data.startsAt), endsAt: new Date(input.data.endsAt) };
  const result = await identityPrisma.$transaction(async tx => {
    const institution = await tx.institution.findUnique({ where: { id: institutionId }, select: { id: true } });
    if (!institution) return null;
    const subscription = await tx.institutionSubscription.upsert({ where: { institutionId }, create: { institutionId, ...data }, update: data });
    await tx.adminAuditEvent.create({ data: { actorUserId, institutionId, action: 'central.subscription.upsert', targetType: 'institution_subscription', targetId: institutionId, details: { ...input.data } } });
    return subscription;
  }, { isolationLevel: 'Serializable' });
  if (!result) { response.sendStatus(404); return; }
  response.json({ subscription: result });
});

centralAdminRouter.put('/institutions/:institutionId/service-grants/:membershipId', commercialAdminGuard, async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  const actorUserId = await requireCentralActor(request, response, ['OWNER']);
  if (!actorUserId) return;
  const params = z.object({ institutionId: z.string().uuid(), membershipId: z.string().uuid() }).safeParse(request.params);
  const input = serviceGrantInput.safeParse(request.body);
  if (!params.success || !input.success) { response.status(400).json({ error: { code: 'INVALID_SERVICE_GRANT' } }); return; }
  const { institutionId, membershipId } = params.data;
  const { enabled } = input.data;
  const result = await identityPrisma.$transaction(async tx => {
    const membership = await tx.institutionMembership.findFirst({ where: { id: membershipId, institutionId }, select: { id: true, user: { select: { status: true } }, institution: { select: { status: true } } } });
    if (!membership) return null;
    if (enabled && (membership.user.status !== 'ACTIVE' || membership.institution.status !== 'ACTIVE')) return 'inactive' as const;
    const grant = await tx.institutionServiceGrant.upsert({ where: { membershipId }, create: { membershipId, enabled }, update: { enabled } });
    await tx.adminAuditEvent.create({ data: { actorUserId, institutionId, action: 'central.subscription.service_grant', targetType: 'institution_service_grant', targetId: membershipId, details: { enabled } } });
    return grant;
  });
  if (!result) { response.sendStatus(404); return; }
  if (result === 'inactive') { response.status(409).json({ error: { code: 'INACTIVE_SERVICE_MEMBER' } }); return; }
  response.json({ grant: result });
});

centralAdminRouter.get('/audit', async (request, response) => {
  const actorUserId = await requireCentralActor(request, response);
  if (!actorUserId) return;

  const institutionId = typeof request.query.institutionId === 'string'
    ? request.query.institutionId.trim()
    : '';
  const limitInput = typeof request.query.limit === 'string' ? Number(request.query.limit) : 100;
  const limit = Number.isFinite(limitInput) ? Math.min(Math.max(Math.trunc(limitInput), 1), 250) : 100;

  const events = await identityPrisma.adminAuditEvent.findMany({
    ...(institutionId ? { where: { institutionId } } : {}),
    orderBy: { createdAt: 'desc' },
    take: limit,
  });
  response.status(200).json({
    events: events.map((event) => ({
      id: event.id,
      actorUserId: event.actorUserId,
      apiCredentialId: event.apiCredentialId,
      institutionId: event.institutionId,
      action: event.action,
      targetType: event.targetType,
      targetId: event.targetId,
      details: event.details,
      ipAddress: event.ipAddress,
      createdAt: event.createdAt.toISOString(),
    })),
  });
});

async function requireCentralActor(
  request: Request,
  response: Response,
  roles: Array<'ADMIN' | 'OWNER'> = ['ADMIN', 'OWNER'],
): Promise<string | null> {
  const userId = await currentUserId(request);
  if (!userId) {
    response.status(401).json({ error: { code: 'AUTHENTICATION_REQUIRED', message: 'Authentication is required.' } });
    return null;
  }
  try {
    await requireCentralAdmin(userId, roles);
    return userId;
  } catch (error) {
    response.status(403).json({ error: { code: 'CENTRAL_ADMIN_REQUIRED', message: errorMessage(error) } });
    return null;
  }
}

async function ensureAnotherCentralOwner(excludedGrantId: string): Promise<void> {
  const owners = await identityPrisma.centralAdminGrant.count({
    where: { role: 'OWNER', id: { not: excludedGrantId } },
  });
  if (owners < 1) throw new Error('The central administration must keep at least one owner.');
}

async function ensureAnotherInstitutionOwner(institutionId: string, excludedMembershipId: string): Promise<void> {
  const owners = await identityPrisma.institutionMembership.count({
    where: { institutionId, role: 'OWNER', id: { not: excludedMembershipId } },
  });
  if (owners < 1) throw new Error('The institution must keep at least one owner.');
}

async function audit(
  request: Request,
  input: Omit<Parameters<typeof writeAdminAuditEvent>[0], 'ipAddress'>,
): Promise<void> {
  await writeAdminAuditEvent({
    ...input,
    ...(request.ip ? { ipAddress: request.ip } : {}),
  });
}

async function currentUserId(request: Request): Promise<string | null> {
  const token = readSessionToken(request);
  return token ? getUserIdForSession(token) : null;
}

function readSessionToken(request: Request): string | undefined {
  const authorization = request.headers.authorization?.trim();
  if (authorization?.toLowerCase().startsWith('bearer ')) {
    const token = authorization.slice(7).trim();
    if (token && !token.startsWith('omi_ia_')) return token;
  }
  const cookieHeader = request.headers.cookie;
  if (!cookieHeader) return undefined;
  return readOmiSessionCookie(cookieHeader);
}

function serializeInstitution(institution: {
  id: string;
  name: string;
  rorId: string | null;
  status: 'ACTIVE' | 'DISABLED';
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: institution.id,
    name: institution.name,
    rorId: institution.rorId,
    status: institution.status,
    createdAt: institution.createdAt.toISOString(),
    updatedAt: institution.updatedAt.toISOString(),
  };
}

function serializeOperator(grant: {
  id: string;
  userId: string;
  role: 'ADMIN' | 'OWNER';
  createdAt: Date;
  user: { email: string; fullName: string };
}) {
  return {
    id: grant.id,
    userId: grant.userId,
    email: grant.user.email,
    fullName: grant.user.fullName,
    role: grant.role,
    createdAt: grant.createdAt.toISOString(),
  };
}

function serializeInstitutionAdmin(member: {
  id: string;
  userId: string;
  role: 'MEMBER' | 'ADMIN' | 'OWNER';
  institutionalEmail: string | null;
  identityId: string | null;
  createdAt: Date;
  user: { email: string; fullName: string };
  identity: { provider: 'ORCID' | 'OIDC' | 'SAML' | 'GITHUB' | 'SOCIAL'; displayName: string | null } | null;
}) {
  return {
    id: member.id,
    userId: member.userId,
    email: member.user.email,
    fullName: member.user.fullName,
    role: member.role,
    institutionalEmail: member.institutionalEmail,
    identityId: member.identityId,
    identityProvider: member.identity?.provider ?? null,
    identityDisplayName: member.identity?.displayName ?? null,
    createdAt: member.createdAt.toISOString(),
  };
}

function serializeCredential(credential: {
  id: string;
  institutionId: string;
  label: string;
  tokenPrefix: string;
  scopes: string[];
  status: 'ACTIVE' | 'REVOKED';
  expiresAt: Date | null;
  lastUsedAt: Date | null;
  createdAt: Date;
  revokedAt: Date | null;
}) {
  return {
    id: credential.id,
    institutionId: credential.institutionId,
    label: credential.label,
    tokenPrefix: credential.tokenPrefix,
    scopes: credential.scopes,
    status: credential.status,
    expiresAt: credential.expiresAt?.toISOString() ?? null,
    lastUsedAt: credential.lastUsedAt?.toISOString() ?? null,
    createdAt: credential.createdAt.toISOString(),
    revokedAt: credential.revokedAt?.toISOString() ?? null,
  };
}

function cleanNullable(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return value.trim() || null;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Central administration request failed.';
}
