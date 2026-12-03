import type { Response } from 'express';
import { env } from '../config/env.js';
import { identityPrisma } from '../lib/identityPrisma.js';
import { recordInstitutionUsage } from './institutionUsageService.js';
import { usageMetricForActor } from './institutionUsagePolicy.js';
import { observeInstitutionServiceAccess, type InstitutionServiceActor, type InstitutionServiceObservationSnapshot } from './subscriptionPolicy.js';

async function loadSnapshot(actor: InstitutionServiceActor): Promise<InstitutionServiceObservationSnapshot | null> {
  if (actor.kind === 'member') {
    const row = await identityPrisma.institutionMembership.findFirst({
      where: { id: actor.membershipId, userId: actor.userId, institutionId: actor.institutionId },
      select: { id: true, userId: true, institutionId: true, role: true, user: { select: { status: true } }, serviceGrant: { select: { enabled: true } }, institution: { select: { status: true, subscription: true } } },
    });
    if (!row) return null;
    return { kind: 'member', membershipId: row.id, userId: row.userId, institutionId: row.institutionId, role: row.role, accountActive: row.user.status === 'ACTIVE', explicitlyGranted: row.serviceGrant?.enabled === true, institutionActive: row.institution.status === 'ACTIVE', subscription: row.institution.subscription };
  }
  const row = await identityPrisma.institutionApiCredential.findFirst({
    where: { id: actor.credentialId, institutionId: actor.institutionId },
    select: { id: true, institutionId: true, status: true, expiresAt: true, scopes: true, institution: { select: { status: true, subscription: true } } },
  });
  if (!row) return null;
  return { kind: 'credential', credentialId: row.id, institutionId: row.institutionId, credentialActive: row.status === 'ACTIVE', expiresAt: row.expiresAt, scopes: row.scopes, institutionActive: row.institution.status === 'ACTIVE', subscription: row.institution.subscription };
}

/** Call only after successful existing authorization and operation; never use as a gate. */
export async function annotateInstitutionServiceObservation(response: Response, actor: InstitutionServiceActor): Promise<void> {
  const observedAt = new Date();
  const observation = await observeInstitutionServiceAccess(env.OMI_INSTITUTION_SUBSCRIPTION_SHADOW, actor, loadSnapshot, () => observedAt);
  if (observation !== null) {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-OMI-Subscription-Observation', observation);
    if (env.OMI_INSTITUTION_USAGE_METERING) {
      try {
        await recordInstitutionUsage(actor.institutionId, usageMetricForActor(actor), observation, observedAt);
      } catch {
        // A diagnostic write must not alter existing authorization or successful operations.
        response.setHeader('X-OMI-Usage-Observation', 'unavailable');
      }
    }
  }
}
