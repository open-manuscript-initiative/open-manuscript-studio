import assert from 'node:assert/strict';
import test from 'node:test';

import {
  PublicationProvenanceBudget,
  PublicationProvenanceBudgetError,
  publicationProvenanceLimits,
  utf8ByteLength,
} from '../src/services/publicationProvenanceBudget.ts';

const MIB = 1024 * 1024;
const budgetError = (reason: 'busy' | 'size') => (error: unknown) =>
  error instanceof PublicationProvenanceBudgetError && error.reason === reason;

test('provenance policy uses only positive finite numeric memory hints', () => {
  for (const hint of [0.25, 0.5, 1, 2]) {
    assert.deepEqual(publicationProvenanceLimits(hint), { maxActiveBuilds: 1, maxInputBytes: 128 * MIB });
  }
  for (const hint of [2.01, 4, 7.99, undefined, null, '', '2', '8', false, {}, [], 0, -1, NaN, Infinity, -Infinity]) {
    assert.deepEqual(publicationProvenanceLimits(hint), { maxActiveBuilds: 2, maxInputBytes: 256 * MIB });
  }
  for (const hint of [8, 16, 64]) {
    assert.deepEqual(publicationProvenanceLimits(hint), { maxActiveBuilds: 2, maxInputBytes: 512 * MIB });
  }
});

test('preparation slots are acquired synchronously and cannot wait past capacity', () => {
  const budget = new PublicationProvenanceBudget({ maxActiveBuilds: 2, maxInputBytes: 12 });
  const first = budget.acquire();
  const second = budget.acquire();
  assert.equal(budget.activeBuilds, 2);
  assert.equal(budget.inputBytes, 0);
  assert.throws(() => budget.acquire(), budgetError('busy'));
  assert.equal(budget.activeBuilds, 2);
  first.release();
  const replacement = budget.acquire();
  assert.equal(budget.activeBuilds, 2);
  second.release();
  replacement.release();
  assert.equal(budget.activeBuilds, 0);
});

test('exact aggregate bytes are reusable after idempotent release', () => {
  const budget = new PublicationProvenanceBudget({ maxActiveBuilds: 2, maxInputBytes: 12 });
  const first = budget.acquire();
  const second = budget.acquire();
  first.reserve(0);
  first.reserve(4);
  first.reserve(3);
  second.reserve(5);
  assert.equal(budget.inputBytes, 12);
  assert.throws(() => second.reserve(1), budgetError('busy'));
  assert.equal(budget.inputBytes, 12, 'a rejected reservation must leave accounting unchanged');
  first.release();
  first.release();
  assert.equal(budget.activeBuilds, 1);
  assert.equal(budget.inputBytes, 5);
  assert.throws(() => first.reserve(1));
  assert.equal(budget.inputBytes, 5);
  const third = budget.acquire();
  third.reserve(7);
  assert.equal(budget.inputBytes, 12);
  second.release();
  assert.equal(budget.inputBytes, 7);
  third.release();
  assert.equal(budget.activeBuilds, 0);
  assert.equal(budget.inputBytes, 0);
});

test('an oversized build is distinguished from temporary contention with another reservation', () => {
  const budget = new PublicationProvenanceBudget({ maxActiveBuilds: 2, maxInputBytes: 12 });
  const first = budget.acquire();
  const second = budget.acquire();
  assert.throws(() => first.reserve(13), budgetError('size'));
  assert.equal(budget.inputBytes, 0);
  first.reserve(4);
  assert.throws(() => first.reserve(9), budgetError('size'));
  assert.throws(() => second.reserve(12), budgetError('busy'));
  assert.equal(budget.inputBytes, 4);
  first.release();
  second.reserve(12);
  assert.equal(budget.inputBytes, 12);
  second.release();
  assert.equal(budget.inputBytes, 0);
});

test('invalid byte amounts cannot corrupt admission accounting', () => {
  const budget = new PublicationProvenanceBudget({ maxActiveBuilds: 1, maxInputBytes: 12 });
  const reservation = budget.acquire();
  reservation.reserve(3);
  for (const bytes of [-1, 0.5, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => reservation.reserve(bytes), RangeError);
    assert.equal(budget.activeBuilds, 1);
    assert.equal(budget.inputBytes, 3);
  }
  reservation.release();
  assert.equal(budget.activeBuilds, 0);
  assert.equal(budget.inputBytes, 0);
});

test('limits are validated and captured independently of the caller object', () => {
  for (const limits of [
    { maxActiveBuilds: 0, maxInputBytes: 10 },
    { maxActiveBuilds: 1.5, maxInputBytes: 10 },
    { maxActiveBuilds: 1, maxInputBytes: 0 },
    { maxActiveBuilds: 1, maxInputBytes: NaN },
    { maxActiveBuilds: 1, maxInputBytes: Number.MAX_SAFE_INTEGER + 1 },
  ]) assert.throws(() => new PublicationProvenanceBudget(limits), RangeError);
  const limits = { maxActiveBuilds: 1, maxInputBytes: 12 };
  const budget = new PublicationProvenanceBudget(limits);
  limits.maxActiveBuilds = 99;
  limits.maxInputBytes = 99;
  const reservation = budget.acquire();
  assert.throws(() => budget.acquire(), budgetError('busy'));
  assert.throws(() => reservation.reserve(13), budgetError('size'));
  reservation.release();
});

test('UTF-8 accounting exactly matches TextEncoder including malformed surrogate sequences', () => {
  const cases = [
    '', 'plain ASCII\0\n', 'Árvíztűrő tükörfúrógép', 'ελληνικά — українська — 漢字',
    '😀🧪', '\ud800', '\udfff', '\ud800A', '\ud800\ud800\udc00', '\udc00\ud800',
    'A'.repeat(1023) + '\ud83d\ude00' + '\ud800' + 'Ő',
  ];
  for (const value of cases) assert.equal(utf8ByteLength(value), new TextEncoder().encode(value).byteLength);
  // Every UTF-16 code unit is exercised, including the complete surrogate ranges.
  const units = Array.from({ length: 0x10000 }, (_, index) => String.fromCharCode(index)).join('');
  assert.equal(utf8ByteLength(units), new TextEncoder().encode(units).byteLength);
});

test('UTF-8 accounting does not allocate an encoded full-input buffer', t => {
  const value = 'Árvíz 😀 \ud800';
  const expected = new TextEncoder().encode(value).byteLength;
  t.mock.method(TextEncoder.prototype, 'encode', () => { throw new Error('Unexpected encoding'); });
  t.mock.method(TextEncoder.prototype, 'encodeInto', () => { throw new Error('Unexpected encoding'); });
  assert.equal(utf8ByteLength(value), expected);
});
