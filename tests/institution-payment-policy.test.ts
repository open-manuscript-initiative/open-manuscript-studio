import assert from 'node:assert/strict';
import test from 'node:test';
import { createSandboxPaymentAdapter, canApplyPaymentOutcome, matchesSyntheticPayment, paymentOutcomes } from '../server/src/services/institutionPaymentPolicy.ts';
const input = { paymentId: 'c0d04160-754a-4bf1-9c2e-6fa8a95c521d', amountMinor: 79000, currency:'EUR', outcome:'succeeded' } as const;
const adapter = createSandboxPaymentAdapter(Buffer.alloc(32, 1));
test('sandbox adapter verifies exact canonical signed event and rejects tampering', () => {
  const envelope = adapter.simulate(input);
  const event = adapter.verify(envelope);
  assert.ok(event);
  assert.equal(event.provider,'sandbox');
  assert.equal(event.amountMinor,79000);
  assert.deepEqual(adapter.verify(adapter.simulate(input)),event);
  assert.equal(adapter.verify({ ...envelope, payload: envelope.payload.replace('79000','1') }),null);
  assert.equal(adapter.verify({ ...envelope, signature:'00'.repeat(32) }),null);
  assert.equal(adapter.verify({ ...envelope, signature:'a'.repeat(63) }),null);
  assert.equal(createSandboxPaymentAdapter(Buffer.alloc(32,2)).verify(envelope),null);
  assert.throws(()=>createSandboxPaymentAdapter(Buffer.alloc(31)));
  assert.throws(()=>adapter.simulate({...input,amountMinor:-1}));
  assert.throws(()=>adapter.simulate({...input,amountMinor:1.5}));
  assert.throws(()=>adapter.simulate({...input,paymentId:'invalid'}));
});
test('exact payment amount, identity and currency are required',()=>{
  const event = adapter.verify(adapter.simulate(input));
  assert.ok(event);
  const payment = {id:input.paymentId,amountMinor:79000,currency:'EUR'};
  assert.equal(matchesSyntheticPayment(payment,event),true);
  assert.equal(matchesSyntheticPayment({...payment,id:'other'},event),false);
  assert.equal(matchesSyntheticPayment({...payment,amountMinor:1},event),false);
  assert.equal(matchesSyntheticPayment({...payment,currency:'USD'},event),false);
});
test('terminal outcomes cannot regress and refund requires success',()=>{
  for (const outcome of paymentOutcomes) {
    assert.equal(canApplyPaymentOutcome('pending',outcome),outcome!=='refunded');
    assert.equal(canApplyPaymentOutcome('succeeded',outcome),outcome==='refunded');
    for (const status of ['failed','cancelled','refunded','unknown']) assert.equal(canApplyPaymentOutcome(status,outcome),false);
  }
});
