import { previewReadCubeSync, readCubeRecords } from '../src/services/readCubeSync.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { integrationCatalog } from '../src/integrations/registry.ts';
import { createBibliographicRecord, getBibliographicIdentifier } from '../src/model/citations.ts';
import { exportReadCubeRis, parseReadCubeLibrary, searchReadCube } from '../src/services/readCube.ts';

test('ReadCube keeps local exchange available alongside optional personal API access', () => {
  const descriptor = integrationCatalog.find(item => item.id === 'readcube');
  assert.deepEqual(descriptor?.authenticationModes, ['none', 'user_api_key']);
  assert.deepEqual(descriptor?.permissions, ['references.read']);
  assert.equal(descriptor?.requiresServerSecret, false);
  assert.equal(descriptor?.status, 'available');
  assert.equal(descriptor?.enterpriseSupport, 'preview');
});

test('ReadCube CSV preserves quoted fields and isolates private library information', () => {
  const library = parseReadCubeLibrary([
    '\uFEFFTitle,Authors,Year,Type,Journal,DOI,PMID,Library URL,PDF URL,Notes',
    '"A ""régi"",\nkönyv","Minta, Éva; Másik, Béla",2020,Journal Article,Szemle,https://doi.org/10.1000/ABC,123,https://app.readcube.com/item/1,https://example.test/private.pdf,secret',
    ',Anonymous,,Book,,,,,,',
    'Book,,,Book,,,,https://readcube.com.example.test/private,,',
  ].join('\r\n'), 'Papers.CSV');
  assert.equal(library.skipped, 1);
  assert.equal(library.items.length, 2);
  const [first, second] = library.items;
  assert.equal(first.record.title, 'A "régi", könyv');
  assert.equal(first.record.contributors[1].familyName, 'Másik');
  assert.equal(first.record.containerTitle, 'Szemle');
  assert.equal(getBibliographicIdentifier(first.record, 'doi'), '10.1000/ABC');
  assert.equal(first.libraryUrl, 'https://app.readcube.com/item/1');
  assert.equal(second.libraryUrl, undefined);
  assert.equal(second.record.type, 'book');
  assert.doesNotMatch(JSON.stringify(first.record), /secret|private.pdf|readcube/);
  assert.deepEqual(searchReadCube(library.items, 'eva 10.1000/abc REGI 123'), [first]);
  assert.deepEqual(searchReadCube(library.items, 'secret'), []);
});

test('invalid CSV and unsupported files are rejected and links are checked', () => {
  assert.throws(() => parseReadCubeLibrary('Title,Year\n"incomplete,2026', 'a.csv'));
  assert.throws(() => parseReadCubeLibrary('Title\nBook', 'text.exe'));
  for (const link of ['javascript:alert(1)', 'https://example.org@readcube.com/private', 'http://readcube.com/file', 'https://fakereadcube.com/']) {
    const { items } = parseReadCubeLibrary('Title,Library URL,URL\nTest,' + link + ',file:///tmp/private', 'a.csv');
    assert.equal(items[0].libraryUrl, undefined);
    assert.equal(items[0].record.url, undefined);
  }
});

test('ReadCube supports BibTeX and BOM-prefixed RIS without local file paths', () => {
  const bib = parseReadCubeLibrary('@book{bk, title={Printed work}, year={1692}, author={Author, Anna}}', 'a.bib');
  assert.equal(bib.items[0].record.type, 'book');
  const ris = parseReadCubeLibrary('\uFEFFTY  - BOOK\nTI  - Study\nL1  - file:///private.pdf\nER  -\nTY  - JOUR\nER  -', 'b.ris');
  assert.equal(ris.items[0].record.type, 'book');
  assert.equal(ris.skipped, 1);
  assert.doesNotMatch(JSON.stringify(ris), /private.pdf/);
});

test('RIS metadata round trip cannot inject records or disclose private IDs', () => {
  const record = createBibliographicRecord({
    type: 'journal-article', title: 'Árvíz', subtitle: 'Research', pages: '12–35',
    contributors: [{ id: 'one', role: 'author', familyName: 'Minta', givenName: 'Éva' }],
    identifiers: [{ scheme: 'doi', value: 'doi:10.1000/test' }, { scheme: 'issn', value: '1234-5678' },
      { scheme: 'pmid', value: '12345' }, { scheme: 'zotero', value: 'private-id' }],
    url: 'https://app.readcube.com/private',
  });
  const ris = exportReadCubeRis([record, { ...record, title: 'A\r\nER  -\nTY  - BOOK\nTI  - injected' }]);
  assert.doesNotMatch(ris, /private|zotero/);
  assert.ok(ris.includes("DB  - PubMed\r\nAN  - 12345"));
  const { items } = parseReadCubeLibrary(ris, 'return.ris');
  assert.equal(items.length, 2);
  const first = items[0].record;
  assert.equal(first.title, 'Árvíz: Research');
  assert.equal(first.pages, '12-35');
  assert.equal(first.contributors[0].familyName, 'Minta');
  assert.equal(getBibliographicIdentifier(first, 'doi'), '10.1000/test');
  assert.equal(getBibliographicIdentifier(first, 'pmid'), '12345');
  assert.equal(getBibliographicIdentifier(first, 'issn'), '1234-5678');
});

test('Enterprise sync preserves OMI identity and local-only metadata across repeated pulls', () => {
  const local = createBibliographicRecord({ title: 'Old', publisher: 'Local press',
    identifiers: [{ scheme: 'doi', value: '10.1000/ABC' }, { scheme: 'local', value: 'keep' }] });
  const raw = [{ id: 'a'.repeat(64), title: 'New', DOI: 'https://doi.org/10.1000/abc',
    author: [{ family: 'Minta', given: 'Éva' }], type: 'article-journal' }];
  const [change] = previewReadCubeSync([local], readCubeRecords(raw));
  assert.equal(change.kind, 'update');
  assert.equal(change.record.id, local.id);
  assert.equal(change.record.publisher, 'Local press');
  assert.equal(getBibliographicIdentifier(change.record, 'local'), 'keep');
  assert.equal(getBibliographicIdentifier(change.record, 'readcube'), raw[0].id);
  assert.equal(local.title, 'Old');
  assert.equal(previewReadCubeSync([change.record], readCubeRecords(raw))[0].kind, 'unchanged');
  assert.deepEqual(previewReadCubeSync([change.record], []), []);
});

test('same external identity refreshes without a DOI and ambiguous or differing DOI links are blocked', () => {
  const raw = { id: 'a'.repeat(64), title: 'Book', type: 'book' };
  const local = readCubeRecords([raw]);
  const [change] = previewReadCubeSync(local, readCubeRecords([{ ...raw, title: 'New book' }]));
  assert.equal(change.kind, 'update');
  assert.equal(change.record.id, local[0].id);
  assert.equal(previewReadCubeSync([], local)[0].kind, 'new');
  const linked = readCubeRecords([{ ...raw, DOI: '10.1000/first' }]);
  assert.equal(previewReadCubeSync(linked, readCubeRecords([{ ...raw, DOI: '10.1000/other' }]))[0].kind, 'conflict');
  const ambiguous = readCubeRecords(['b', 'c'].map(c => ({ ...raw, id: c.repeat(64), DOI: '10.1000/first' })));
  assert.deepEqual(previewReadCubeSync([], ambiguous).map(c => c.kind), ['conflict', 'conflict']);
  assert.equal(previewReadCubeSync(ambiguous, linked)[0].kind, 'conflict');
  assert.throws(() => readCubeRecords([raw, raw]));
  assert.throws(() => readCubeRecords([{ title: 'Missing ID' }]));
});
