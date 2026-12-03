import assert from 'node:assert/strict';
import test from 'node:test';
import { buildBillingDraft, draftCatalogueVersion, isBillingDate } from '../server/src/services/institutionBillingPolicy.ts';
test('date-only billing period is validated, UTC and calendar based', () => {
  for (const invalid of ['2026-02-29','2026-13-01','2026-04-31','2026-1-01','2026-12-01\n','2026-12-01T00:00:00Z']) assert.equal(isBillingDate(invalid), false);
  assert.equal(isBillingDate('2028-02-29'), true);
  assert.equal(buildBillingDraft({ planCode:'journal', billingInterval:'monthly', periodStart:'2027-01-31' })?.periodEnd,'2027-02-28');
  assert.equal(buildBillingDraft({ planCode:'publisher', billingInterval:'yearly', periodStart:'2028-02-29' })?.periodEnd,'2029-02-28');
  assert.equal(buildBillingDraft({ planCode:'institutional', billingInterval:'yearly', periodStart:'9999-12-01' }),null);
});
test('draft amounts are server-owned integer cents and versioned, no personal or enterprise price', () => {
  assert.deepEqual(buildBillingDraft({ planCode:'journal', billingInterval:'monthly', periodStart:'2026-12-03' }), { planCode:'journal', billingInterval:'monthly', periodStart:'2026-12-03', periodEnd:'2027-01-03', currency:'EUR', amountMinor:2900, catalogueVersion:draftCatalogueVersion });
  assert.equal(buildBillingDraft({ planCode:'publisher', billingInterval:'yearly', periodStart:'2026-12-03' })?.amountMinor,79000);
  assert.equal(buildBillingDraft({ planCode:'institutional', billingInterval:'yearly', periodStart:'2026-12-03' })?.amountMinor,149000);
  assert.equal(buildBillingDraft({ planCode:'enterprise' as 'journal', billingInterval:'monthly', periodStart:'2026-12-03' }),null);
  assert.equal(buildBillingDraft({ planCode:'personal' as 'journal', billingInterval:'monthly', periodStart:'2026-12-03' }),null);
});
