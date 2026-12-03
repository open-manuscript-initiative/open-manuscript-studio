import assert from 'node:assert/strict';
import test from 'node:test';
import {expiryMailStage,formatExpiryMail} from '../server/src/services/institutionExpiryMailPolicy.ts';
const end=new Date('2027-01-02T12:00:00Z');
const sub={planCode:'publisher',status:'trial',startsAt:new Date('2026-12-03T12:00:00Z'),endsAt:end};
test('expiry windows are disjoint, bounded and exclude inactive subscriptions',()=>{
  assert.equal(expiryMailStage(sub,new Date('2026-12-26T11:59:59Z')),null);
  assert.equal(expiryMailStage(sub,new Date('2026-12-26T12:00:00Z')),'expiring');
  assert.equal(expiryMailStage(sub,end),'expired');
  assert.equal(expiryMailStage(sub,new Date('2027-01-09T12:00:00Z')),null);
  assert.equal(expiryMailStage({...sub,status:'suspended'},end),null);
  assert.equal(expiryMailStage(null,end),null);
});
test('generic UTF-8 mail contains no subscription details and rejects injected headers',()=>{
  const mail=formatExpiryMail('owner@example.test','OMI <sender@example.test>','hu');
  assert.ok(mail.includes('To: owner@example.test'));
  const body=Buffer.from(mail.split('\r\n\r\n')[1]??'','base64').toString('utf8');
  assert.ok(body.includes('OMI Personal ingyenes marad'));
  assert.ok(!body.includes('publisher'));
  assert.throws(()=>formatExpiryMail('x@example.test\n','sender@example.test','en'));
  for (const control of [0, 9, 10, 13, 31, 127]) {
    assert.throws(()=>formatExpiryMail('x@example.test'+String.fromCharCode(control),'sender@example.test','en'));
    assert.throws(()=>formatExpiryMail('x@example.test','sender@example.test'+String.fromCharCode(control),'en'));
  }
  assert.throws(()=>formatExpiryMail('x@example.test\nBcc: other@example.test','sender@example.test','en'));
  assert.throws(()=>formatExpiryMail('x@example.test','sender@example.test\nBcc: other@example.test','en'));
});
