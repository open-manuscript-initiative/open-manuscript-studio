import assert from 'node:assert/strict';
import test from 'node:test';
import { personalFeatures, planFeatures, resolveInstitutionalServiceAccess, canStartInstitutionTrial, institutionTrialWindow, manualSubscriptionStatuses } from '../server/src/services/subscriptionPolicy.ts';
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
