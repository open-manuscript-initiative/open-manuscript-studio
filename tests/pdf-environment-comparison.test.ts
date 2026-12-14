import assert from 'node:assert/strict';
import test from 'node:test';
import { comparePdfEnvironments, readDeclaration } from '../src/services/pdfEnvironmentComparison.ts';

const icc = { condition: 'fogra51', version: '4.3.0', sha256: 'a'.repeat(64) };
const source = {
  protocol: 'omi-pdf-environment/1', renderer: 'vivliostyle-cli', rendererVersion: '11.0.4',
  fonts: [{ family: 'Árvíz Test', versions: [65536, 65537] }], iccProfiles: [icc],
};
const parse = (data: unknown) => readDeclaration(new Blob([JSON.stringify(data) + '\n']));

test('normalized names and reordered revisions preserve the original declaration', async () => {
  const before = await parse(source);
  const after = await parse({ ...source, fonts: [{ family: 'árvíz   TEST'.normalize('NFD'), versions: [65537, 65536] }] });
  assert.deepEqual(comparePdfEnvironments(before, after), { changes: [], unknown: false, empty: false });
  assert.deepEqual(after.fonts[0].versions, [65537, 65536]);
});

test('compare exact font revisions and ICC hashes, additions and removals in both directions', async () => {
  const before = await parse(source);
  const after = await parse({ ...source, fonts: [
    { family: 'Árvíz Test', versions: [65536, 65538] }, { family: 'New', versions: [0] },
  ], iccProfiles: [{ ...icc, sha256: 'b'.repeat(64) }] });
  const result = comparePdfEnvironments(before, after);
  assert.equal(result.unknown, true);
  assert.deepEqual(result.changes.map(row => [row.name, row.kind]), [
    ['Árvíz Test', 'changed'], ['ICC · FOGRA51', 'changed'], ['New', 'added'],
  ]);
  assert.equal(result.changes[0].after, '65536, 65538');
  assert.equal(result.changes[2].after, '?');
  assert.equal(comparePdfEnvironments(after, before).changes[1].kind, 'removed');
  const other = await parse({ ...source, iccProfiles: [{ ...icc, version: '4.2.0' }] });
  assert.equal(comparePdfEnvironments(before, other).changes[0].kind, 'changed');
});

test('empty inventories are explicit and distinct from invalid declarations', async () => {
  const empty = await parse({ ...source, fonts: [], iccProfiles: [] });
  assert.equal(comparePdfEnvironments(empty, empty).empty, true);
  assert.deepEqual(comparePdfEnvironments(await parse(source), empty).changes.map(row => row.kind), ['removed', 'removed']);
  await assert.rejects(parse({ ...source, rendererVersion: 'other' }));
  await assert.rejects(readDeclaration(new Blob([])));
  await assert.rejects(readDeclaration(new Blob([new Uint8Array(65537)])), RangeError);
});
