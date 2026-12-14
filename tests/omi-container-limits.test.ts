import assert from 'node:assert/strict';
import test from 'node:test';
import {
  inspectOmiContainerEntrySizes, MAX_OMI_IMPORT_BYTES, MAX_OMI_IMPORT_ENTRIES,
  MAX_OMI_IMPORT_ENTRY_BYTES, MAX_OMI_IMPORT_TOTAL_BYTES, OmiContainerLimitError,
} from '../src/model/omiContainerLimits.ts';
import { buildOmiContainer } from '../src/services/omiContainer.ts';
import { inspectOmiContainer } from '../src/services/omiContainerImport.ts';
import { createVersionedTestManuscript } from './testManuscriptFixture.ts';

test('container admission rejects an oversized history member without allocating its payload', () => {
  const atLimit = inspectOmiContainerEntrySizes([{ path: 'manuscript/history.json', byteLength: MAX_OMI_IMPORT_ENTRY_BYTES }]);
  assert.deepEqual(atLimit.diagnostics, []);
  const oversized = inspectOmiContainerEntrySizes([{ path: 'manuscript/history.json', byteLength: MAX_OMI_IMPORT_ENTRY_BYTES + 1 }]);
  assert.equal(oversized.diagnostics.some(item => item.code === 'container-entry-too-large' && item.targetId === 'manuscript/history.json'), true);
});

test('STORE archive admission counts ZIP overhead and UTF-8 names before allocating ZIP buffers', () => {
  const tiny = inspectOmiContainerEntrySizes([{ path: 'á', byteLength: 10 }]);
  assert.equal(tiny.archiveBytes, 112); // 22 end + 30 local + 46 directory + 2 UTF-8 names of 2 bytes + 10 payload.
  const almostFull = inspectOmiContainerEntrySizes([
    { path: 'first', byteLength: MAX_OMI_IMPORT_ENTRY_BYTES },
    { path: 'second', byteLength: MAX_OMI_IMPORT_BYTES - MAX_OMI_IMPORT_ENTRY_BYTES },
  ]);
  assert.equal(almostFull.totalBytes, MAX_OMI_IMPORT_BYTES);
  assert.equal(almostFull.diagnostics.some(item => item.code === 'container-too-large'), true);
});

test('container admission shares entry-count and expanded-size limits with import', () => {
  const tooMany = Array.from({ length: MAX_OMI_IMPORT_ENTRIES + 1 }, (_, index) => ({ path: `asset-${index}`, byteLength: 0 }));
  assert.equal(inspectOmiContainerEntrySizes(tooMany).diagnostics[0]?.code, 'container-too-many-entries');
  const expanded = inspectOmiContainerEntrySizes(Array.from({ length: 5 }, (_, index) => ({
    path: `asset-${index}`, byteLength: MAX_OMI_IMPORT_TOTAL_BYTES / 4,
  })));
  assert.equal(expanded.diagnostics.some(item => item.code === 'container-expanded-size-limit'), true);
  for (const byteLength of [-1, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(inspectOmiContainerEntrySizes([{ path: 'invalid', byteLength }]).diagnostics[0]?.code, 'invalid-container-entry-size');
  }
});

test('oversized asset declarations stop container export before reader calls or history changes', async () => {
  const manuscript = createVersionedTestManuscript();
  manuscript.assets = [{ id: 'large', modelVersion: '0.1.0-alpha.1', role: 'figure', fileName: 'large.png', mediaType: 'image/png',
    size: MAX_OMI_IMPORT_ENTRY_BYTES + 1, checksum: { algorithm: 'sha256', scope: 'raw-bytes', value: '0'.repeat(64) } }];
  const history = JSON.stringify(manuscript.revisionHistory);
  let reads = 0;
  await assert.rejects(buildOmiContainer(manuscript, async () => { reads++; return undefined; }),
    (error: unknown) => error instanceof OmiContainerLimitError && error.diagnostics.some(item => item.code === 'container-entry-too-large'));
  assert.equal(reads, 0);
  assert.equal(JSON.stringify(manuscript.revisionHistory), history);
});

test('ordinary containers still round-trip through the unchanged import limits', async () => {
  const manuscript = createVersionedTestManuscript();
  const history = JSON.stringify(manuscript.revisionHistory);
  const exported = await buildOmiContainer(manuscript);
  assert.equal(exported.validForExport, true, JSON.stringify(exported.diagnostics));
  const imported = await inspectOmiContainer(exported.bytes);
  assert.equal(imported.validForImport, true, JSON.stringify(imported.diagnostics));
  assert.deepEqual(imported.manuscript?.revisionHistory, JSON.parse(history));
  assert.equal(JSON.stringify(manuscript.revisionHistory), history);
});
