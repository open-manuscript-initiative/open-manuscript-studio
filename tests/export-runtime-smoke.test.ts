import assert from 'node:assert/strict';
import test from 'node:test';

import { buildHtmlPackage } from '../src/services/exportHtmlPackage.ts';
import { omiJsonFileName, serializeOmiJson } from '../src/services/exportOmi.ts';
import { createVersionedTestManuscript } from './testManuscriptFixture.ts';

test('core portable export payloads have stable filenames and serializable content', async () => {
  const manuscript = createVersionedTestManuscript();
  manuscript.title = 'Árvíztűrő tükörfúrógép';

  assert.equal(omiJsonFileName(manuscript), 'arvizturo-tukorfurogep.omi.json');
  assert.equal(JSON.parse(serializeOmiJson(manuscript)).id, manuscript.id);

  const html = await buildHtmlPackage(manuscript);
  assert.equal(html.validForExport, true);
  assert.match(html.fileName, /\.html\.zip$/);
  assert.ok(html.bytes.byteLength > 0);
});

test('a stale decision export stops before browser delivery', async t => {
  const { saveExportBlob } = await import('../src/services/exportFileDelivery.ts');
  const urls = t.mock.method(URL, 'createObjectURL');
  const checkpoint = new Blob(['{}'], { type: 'application/json' });
  await assert.rejects(saveExportBlob(checkpoint, 'OMI-dontesek.json', () => {
    throw new Error('Review changed');
  }), /Review changed/);
  assert.equal(urls.mock.callCount(), 0);
});
