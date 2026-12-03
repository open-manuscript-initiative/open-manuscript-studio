import assert from 'node:assert/strict';
import test from 'node:test';
import { canRespondToInstitutionInvitation, institutionInvitationExpiry } from '../server/src/services/institutionInvitationPolicy.ts';
const now = new Date('2026-12-03T12:00:00Z');
const expiresAt = institutionInvitationExpiry(now);
const invite = { expectedUserId: 'target', invitationUserId: 'target', status: 'pending', expiresAt, accountActive: true, institutionActive: true };
test('account-bound invitation has a seven-day exclusive expiry', () => {
  assert.equal(expiresAt.toISOString(), '2026-12-10T12:00:00.000Z');
  assert.equal(canRespondToInstitutionInvitation(invite, now), true);
  assert.equal(canRespondToInstitutionInvitation(invite, expiresAt), false);
  assert.equal(canRespondToInstitutionInvitation(invite, new Date(expiresAt.getTime() - 1)), true);
});
test('wrong accounts, disabled institutions and completed or revoked invitations cannot respond', () => {
  assert.equal(canRespondToInstitutionInvitation({ ...invite, expectedUserId: 'other' }, now), false);
  assert.equal(canRespondToInstitutionInvitation({ ...invite, accountActive: false }, now), false);
  assert.equal(canRespondToInstitutionInvitation({ ...invite, institutionActive: false }, now), false);
  for (const status of ['accepted', 'declined', 'revoked', 'unknown']) assert.equal(canRespondToInstitutionInvitation({ ...invite, status }, now), false);
});
