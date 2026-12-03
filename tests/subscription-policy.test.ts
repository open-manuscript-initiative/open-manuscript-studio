import assert from 'node:assert/strict';
import test from 'node:test';
import { personalFeatures, planFeatures, resolveInstitutionalServiceAccess, canStartInstitutionTrial, institutionTrialWindow, manualSubscriptionStatuses, evaluateInstitutionServiceObservation, observeInstitutionServiceAccess, type InstitutionServiceActor, type InstitutionServiceObservationSnapshot } from '../server/src/services/subscriptionPolicy.ts';
const now = new Date('2026-12-03T12:00:00Z');
const sub = { planCode: 'publisher', status: 'active', startsAt: new Date('2026-12-01T00:00:00Z'), endsAt: new Date('2027-01-01T00:00:00Z') };
const input = { accountActive: true, institutionActive: true, explicitlyGranted: true, subscription: sub };
test('personal authoring, research and portability are independent of subscriptions', () => {
  for (const feature of ['authoring', 'research', 'import-export', 'own-document-access']) assert.ok((personalFeatures as readonly string[]).includes(feature));
  assert.equal(resolveInstitutionalServiceAccess({ ...input, subscription: null }, now).eligible, false);
});
test('affiliation, inactive accounts and disabled institutions never grant services', () => {
  for (const field of ['accountActive', 'institutionActive', 'explicitlyGranted'] as const) assert.deepEqual(resolveInstitutionalServiceAccess({ ...input, [field]: false }, now), { eligible: false, features: [] });
});
test('plan, status and half-open validity period are enforced by the policy', () => {
  assert.deepEqual(resolveInstitutionalServiceAccess(input, now).features, planFeatures.publisher);
  assert.equal(resolveInstitutionalServiceAccess({ ...input, subscription: { ...sub, status: 'trial' } }, now).eligible, true);
  for (const status of ['suspended','cancelled','unknown']) assert.equal(resolveInstitutionalServiceAccess({ ...input, subscription: { ...sub, status } }, now).eligible, false);
  assert.equal(resolveInstitutionalServiceAccess(input, sub.startsAt).eligible, true);
  assert.equal(resolveInstitutionalServiceAccess(input, sub.endsAt).eligible, false);
  assert.equal(resolveInstitutionalServiceAccess(input, new Date('2026-11-30')).eligible, false);
  assert.equal(resolveInstitutionalServiceAccess({ ...input, subscription: { ...sub, planCode: 'unknown' } }, now).eligible, false);
});

test('trial is a single initial 30-day server-owned window, not a manual status', () => {
  const fresh = { institutionActive: true, trialStartedAt: null, hasSubscription: false };
  assert.equal(canStartInstitutionTrial(fresh), true);
  assert.equal(canStartInstitutionTrial({ ...fresh, trialStartedAt: now }), false);
  assert.equal(canStartInstitutionTrial({ ...fresh, hasSubscription: true }), false);
  assert.equal(canStartInstitutionTrial({ ...fresh, institutionActive: false }), false);
  const window = institutionTrialWindow(now);
  assert.equal(window.endsAt.toISOString(), '2027-01-02T12:00:00.000Z');
  assert.equal((manualSubscriptionStatuses as readonly string[]).includes('trial'), false);
  assert.equal(resolveInstitutionalServiceAccess({ ...input, subscription: { ...sub, ...window, status: 'trial' } }, window.endsAt).eligible, false);
});

const humanActor = { kind: 'member', institutionId: 'institution-a', membershipId: 'membership-a', userId: 'user-a' } as const;
const humanRow = { ...humanActor, institutionActive: true, accountActive: true, role: 'ADMIN', explicitlyGranted: true, subscription: { ...sub, planCode: 'institutional' } } as const;
const machineActor = { kind: 'credential', institutionId: 'institution-a', credentialId: 'credential-a', requiredScope: 'members:read' } as const;
const machineRow = { ...machineActor, institutionActive: true, credentialActive: true, expiresAt: null, scopes: ['members:read'], subscription: humanRow.subscription } as const;
test('member service observation checks exact actor, institution, role, grant and plan', () => {
  assert.equal(evaluateInstitutionServiceObservation(humanActor, humanRow, now), 'eligible');
  for (const row of [null, { ...humanRow, institutionId: 'other' }, { ...humanRow, userId: 'other' }, { ...humanRow, membershipId: 'other' }, { ...humanRow, role: 'MEMBER' }, { ...humanRow, explicitlyGranted: false }, { ...humanRow, accountActive: false }, { ...humanRow, institutionActive: false }, { ...humanRow, subscription: null }, { ...humanRow, subscription: sub }]) assert.equal(evaluateInstitutionServiceObservation(humanActor, row, now), 'not-eligible');
  assert.equal(evaluateInstitutionServiceObservation(humanActor, humanRow, sub.endsAt), 'not-eligible');
  assert.equal(evaluateInstitutionServiceObservation(humanActor, machineRow, now), 'not-eligible');
});
test('machine credentials cannot borrow other institutional or personal access', () => {
  assert.equal(evaluateInstitutionServiceObservation(machineActor, machineRow, now), 'eligible');
  for (const row of [{ ...machineRow, institutionId: 'other' }, { ...machineRow, credentialId: 'other' }, { ...machineRow, credentialActive: false }, { ...machineRow, expiresAt: now }, { ...machineRow, scopes: ['members:write'] }, { ...machineRow, subscription: sub }, { ...machineRow, subscription: { ...humanRow.subscription, status: 'suspended' } }]) assert.equal(evaluateInstitutionServiceObservation(machineActor, row, now), 'not-eligible');
  assert.equal(evaluateInstitutionServiceObservation(machineActor, humanRow, now), 'not-eligible');
});
test('shadow mode off makes no lookup and errors stay diagnostic only', async () => {
  let calls = 0;
  const load = async (actor: InstitutionServiceActor): Promise<InstitutionServiceObservationSnapshot> => { calls++; assert.deepEqual(actor, humanActor); return humanRow; };
  assert.equal(await observeInstitutionServiceAccess(false, humanActor, load), null);
  assert.equal(calls, 0);
  assert.equal(await observeInstitutionServiceAccess(true, humanActor, load, () => now), 'eligible');
  assert.equal(calls, 1);
  assert.equal(await observeInstitutionServiceAccess(true, humanActor, async () => { throw new Error('database unavailable'); }), 'unavailable');
});
