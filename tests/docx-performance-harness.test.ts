import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  benchmarkDocxImport,
  semanticSectionDigest,
} from '../scripts/benchmark-docx-import.ts';
import {
  createSyntheticDocxBytes,
} from '../scripts/generate-docx-stress-fixture.ts';
import {
  LARGE_DOCX_THRESHOLD_BYTES,
  MONOGRAPH_DOCUMENT_XML_THRESHOLD_BYTES,
} from '../src/services/docxImportStrategy.ts';
import { createZipFixture } from './zipFixture.ts';

function digest(...children: unknown[]) {
  const content = JSON.stringify({ type: 'doc', content: children });
  return semanticSectionDigest([{
    id: 's1', title: 'Synthetic', blocks: [{ id: 'b1', type: 'paragraph', content }],
  }]);
}

const paragraph = (...content: unknown[]) => ({ type: 'paragraph', content });
const linked = (text: string, href = 'https://example.org/a') => ({
  type: 'text', text, marks: [{ type: 'omiLink', attrs: { href } }],
});

test('benchmark treats an empty content array as omitted but preserves the empty paragraph', () => {
  assert.equal(digest(paragraph()), digest({ type: 'paragraph' }));
  assert.notEqual(digest(paragraph()), digest());
  assert.notEqual(digest(paragraph()), digest(paragraph({ type: 'hardBreak' })));
});

test('benchmark joins only adjacent runs with identical link markup', () => {
  const merged = digest(paragraph(linked('abc')));
  assert.equal(merged, digest(paragraph(linked('a'), linked('b'), linked('c'))));
  assert.notEqual(merged, digest(paragraph(linked('a'), linked('bc', 'https://example.org/b'))));
  assert.notEqual(merged, digest(paragraph(linked('a'), { type: 'text', text: 'bc' })));
  assert.notEqual(merged, digest(paragraph(linked('a'), linked('cb'))));
  assert.notEqual(merged, digest(paragraph(linked('a')), paragraph(linked('bc'))));
});

test('benchmark preserves inline objects and arrays in their attributes', () => {
  const note = { type: 'omiNote', attrs: { id: 'n1', content: [] } };
  const before = digest(paragraph(linked('a'), note, linked('b')));
  assert.notEqual(before, digest(paragraph(linked('ab'))));
  assert.notEqual(before, digest(paragraph(linked('a'), { ...note, attrs: { id: 'n1' } }, linked('b'))));
});

test('synthetic DOCX benchmark reports only metrics and preserves editor semantics', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'omi-docx-benchmark-'));
  const input = join(directory, 'private-title-and-author.docx');
  try {
    await writeFile(input, createSyntheticDocxBytes({
      targetWords: 1_600,
      wordsPerParagraph: 40,
      headingEvery: 10,
      noteEvery: 5,
    }));

    const result = await benchmarkDocxImport({
      input,
      assertRoundTrip: true,
    });
    const serialized = JSON.stringify(result);

    assert.match(result.label, /^sha256-[0-9a-f]{12}$/);
    assert.equal(result.privacy.inputNameRedacted, true);
    assert.equal(result.privacy.contentEmitted, false);
    assert.equal(result.roundTrip.ok, true);
    assert.equal(result.import.annotations, 7);
    assert.equal(result.editorMounting.progressiveRecommended, false);
    assert.ok(result.editorMounting.editingUnits > 0);
    assert.ok(
      result.editorMounting.initiallySelectedUnitJsonBytes
        <= result.editorMounting.allUnitsJsonBytes,
    );
    assert.ok(result.sourceMetrics.words >= 1_600);
    assert.doesNotMatch(serialized, /private-title-and-author/);
    assert.doesNotMatch(serialized, /Synthetic chapter/);
    assert.doesNotMatch(serialized, /manuscript archive metadata/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('DOCX routing uses the central directory even for small compressed packages', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'omi-docx-route-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const namespace = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const footnotes = `<w:footnotes xmlns:w="${namespace}"><w:footnote w:id="1"><w:p><w:r><w:t>Note</w:t></w:r></w:p></w:footnote></w:footnotes>`;
  const start = `<w:document xmlns:w="${namespace}">`;
  const body = '<w:body><w:p><w:r><w:t>First</w:t></w:r></w:p>'
    + '<w:p><w:r><w:t>Second</w:t><w:footnoteReference w:id="1"/></w:r></w:p></w:body></w:document>';
  const threshold = MONOGRAPH_DOCUMENT_XML_THRESHOLD_BYTES;
  for (const [xmlBytes, deflate, route] of [
    [threshold, true, 'monograph'],
    [threshold, false, 'monograph'],
    [threshold - 1, true, 'regular'],
    [LARGE_DOCX_THRESHOLD_BYTES, false, 'large'],
  ] as const) {
    await t.test(`${xmlBytes} bytes, ${deflate ? 'DEFLATE' : 'STORE'} → ${route}`, async () => {
      // XML whitespace keeps the content identical. Data descriptors leave local sizes unset.
      const xml = start + ' '.repeat(xmlBytes - Buffer.byteLength(start + body)) + body;
      const bytes = createZipFixture([
        { name: 'word/footnotes.xml', text: footnotes },
        { name: 'word/document.xml', text: xml, deflate, descriptor: true },
      ]);
      assert.equal(bytes.length < LARGE_DOCX_THRESHOLD_BYTES, deflate);
      const input = join(directory, 'route.docx');
      await writeFile(input, bytes);
      const result = await benchmarkDocxImport({ input, assertRoundTrip: true });
      // Only the monograph reader reports paragraph progress.
      const paragraphs = route === 'monograph' ? 2 : 0;
      assert.equal(result.progress.processedParagraphs, paragraphs);
      assert.equal(result.progress.totalParagraphs, paragraphs);
      assert.equal(result.input.route, route);
      assert.equal(result.input.documentXmlBytes, xmlBytes);
      assert.equal(result.input.monographMode, route === 'monograph');
      assert.equal(result.input.largeDocumentMode, route !== 'regular');
      assert.equal(result.import.stats.notes, 1);
      assert.equal(result.import.annotations, 1);
      assert.equal(result.roundTrip.ok, true);
    });
  }
});
