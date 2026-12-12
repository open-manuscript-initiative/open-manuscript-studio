import assert from 'node:assert/strict';
import test from 'node:test';

import { readServerComputePolicy } from './serverComputePolicy.js';

const enabledOperations = {
  renderPdf: true,
  pressPdf: true,
  pressProof: true,
  inspectPdf: true,
  slicePdf: true,
  importPdf: true,
  validateJats: true,
};

test('default server policy preserves shared processing without exposing environment values', () => {
  const policy = readServerComputePolicy({ DATABASE_URL: 'private-database', PDF_WORKER_SOCKET: '/private/socket' });
  assert.deepEqual(policy, {
    protocol: 'omi-server-compute-policy/1',
    mode: 'shared',
    operations: enabledOperations,
  });
  assert.ok(Object.isFrozen(policy));
  assert.ok(Object.isFrozen(policy.operations));
});

test('coordination-only dominates explicitly enabled processing switches', () => {
  const policy = readServerComputePolicy({
    STUDIO_COMPUTE_MODE: 'coordination-only',
    STUDIO_REMOTE_RENDER_ENABLED: 'true',
    STUDIO_REMOTE_IMPORT_ENABLED: 'true',
    STUDIO_REMOTE_CONVERSION_ENABLED: 'true',
    STUDIO_REMOTE_VALIDATION_ENABLED: 'true',
  });
  assert.equal(policy.mode, 'coordination-only');
  assert.deepEqual(policy.operations, Object.fromEntries(Object.keys(enabledOperations).map((key) => [key, false])));
});

test('all switch combinations enforce independent categories and the two-stage press dependency', () => {
  for (const render of [false, true]) {
    for (const conversion of [false, true]) {
      for (const importPdf of [false, true]) {
        for (const validation of [false, true]) {
          const policy = readServerComputePolicy({
            STUDIO_REMOTE_RENDER_ENABLED: String(render),
            STUDIO_REMOTE_CONVERSION_ENABLED: String(conversion),
            STUDIO_REMOTE_IMPORT_ENABLED: String(importPdf),
            STUDIO_REMOTE_VALIDATION_ENABLED: String(validation),
          });
          assert.deepEqual(policy.operations, {
            renderPdf: render,
            pressPdf: render && conversion,
            pressProof: conversion,
            inspectPdf: conversion,
            slicePdf: conversion,
            importPdf,
            validateJats: validation,
          });
        }
      }
    }
  }
});

test('unknown modes and ambiguous boolean values fail instead of enabling processing', () => {
  for (const value of ['', 'disabled', 'SHARED', 'shared ', true, null]) {
    assert.throws(() => readServerComputePolicy({ STUDIO_COMPUTE_MODE: value }));
  }
  for (const key of [
    'STUDIO_REMOTE_RENDER_ENABLED',
    'STUDIO_REMOTE_IMPORT_ENABLED',
    'STUDIO_REMOTE_CONVERSION_ENABLED',
    'STUDIO_REMOTE_VALIDATION_ENABLED',
  ]) {
    for (const value of ['', '0', '1', 'yes', 'TRUE', 'false ', false, null]) {
      assert.throws(() => readServerComputePolicy({ [key]: value }), `${key}=${String(value)}`);
      assert.throws(() => readServerComputePolicy({ STUDIO_COMPUTE_MODE: 'coordination-only', [key]: value }));
    }
  }
});
