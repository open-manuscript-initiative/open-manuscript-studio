import assert from 'node:assert/strict';
import test from 'node:test';
import { renewalNotice, canRequestRenewal } from '../server/src/services/institutionRenewalPolicy.ts';
const now = new Date('2026-12-03T12:00:00Z');
const subscription = { planCode:'journal', status:'trial', startsAt:new Date('2026-11-10T12:00:00Z'), endsAt:new Date('2026-12-10T12:00:00Z') };
const input = { accountActive:true, institutionActive:true, explicitlyGranted:true, role:'OWNER', subscription };
test('expiry notice uses exact seven-day and exclusive end boundaries',()=>{
  assert.equal(renewalNotice(subscription, new Date(now.getTime()-1))?.status,'active');
  assert.deepEqual(renewalNotice(subscription,now),{status:'expiring',endsAt:subscription.endsAt.toISOString(),daysRemaining:7});
  assert.equal(renewalNotice(subscription,subscription.endsAt)?.status,'expired');
  assert.equal(renewalNotice(subscription,new Date('2026-11-01'))?.status,'upcoming');
  assert.equal(renewalNotice({...subscription,status:'suspended'},now)?.status,'inactive');
  assert.equal(renewalNotice(null,now),null);
});
test('only active explicitly approved owners can request renewal, including after expiry',()=>{
  assert.equal(canRequestRenewal(input,now),true);
  assert.equal(canRequestRenewal(input,subscription.endsAt),true);
  assert.equal(canRequestRenewal(input,new Date(now.getTime()-1)),false);
  for (const field of ['accountActive','institutionActive','explicitlyGranted'] as const) assert.equal(canRequestRenewal({...input,[field]:false},now),false);
  assert.equal(canRequestRenewal({...input,role:'ADMIN'},now),false);
  assert.equal(canRequestRenewal({...input,role:'MEMBER'},now),false);
  assert.equal(canRequestRenewal({...input,subscription:{...subscription,status:'cancelled'}},now),false);
  assert.equal(canRequestRenewal({...input,subscription:null},now),false);
});
