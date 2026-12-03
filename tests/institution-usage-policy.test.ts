import assert from 'node:assert/strict';
import test from 'node:test';
import { isUsageMonth, utcUsageMonth, usageIncrement, usageMetricForActor, summarizeUsage } from '../server/src/services/institutionUsagePolicy.ts';

test('month boundaries are UTC and inputs must be canonical', () => {
  assert.equal(utcUsageMonth(new Date('2027-01-01T00:30:00+01:00')), '2026-12');
  assert.equal(utcUsageMonth(new Date('2027-01-01T00:00:00Z')), '2027-01');
  for (const invalid of ['2026-00','2026-13','2026-1','2026-12-01',' 2026-12','2026-12\n']) assert.equal(isUsageMonth(invalid), false);
  assert.equal(isUsageMonth('2026-12'), true);
});
test('only the authorized actor type selects the metric and each observation counts once', () => {
  assert.equal(usageMetricForActor({ kind:'member', institutionId:'a', membershipId:'b', userId:'c' }), 'institutional-administration');
  assert.equal(usageMetricForActor({ kind:'credential', institutionId:'a', credentialId:'b', requiredScope:'members:read' }), 'institutional-api');
  assert.deepEqual(usageIncrement('eligible'), { eligible:1, ineligible:0, unavailable:0 });
  assert.deepEqual(usageIncrement('not-eligible'), { eligible:0, ineligible:1, unavailable:0 });
  assert.deepEqual(usageIncrement('unavailable'), { eligible:0, ineligible:0, unavailable:1 });
});
test('quota status is advisory, nullable, precise and includes all observed activity', () => {
  const metric = 'institutional-api';
  assert.deepEqual(summarizeUsage(metric), { metric, total:'0', eligible:'0', ineligible:'0', unavailable:'0', limit:null, threshold:'unset' });
  const row = { eligibleCount:2n, ineligibleCount:3n, unavailableCount:1n, advisoryLimit:6 };
  assert.equal(summarizeUsage(metric,row).threshold,'reached');
  assert.equal(summarizeUsage(metric,{...row,advisoryLimit:5}).threshold,'exceeded');
  assert.equal(summarizeUsage(metric,{...row,advisoryLimit:7}).threshold,'below');
  assert.equal(summarizeUsage(metric,{...row,advisoryLimit:0}).threshold,'exceeded');
  assert.equal(summarizeUsage(metric,{...row,eligibleCount:9007199254740993n}).total,'9007199254740997');
});
