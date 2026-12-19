import { buildIdmlExport } from '../src/services/exportIdml.ts';
import { buildOdtExport } from '../src/services/exportOdt.ts';
import { publicPublicationManuscript } from '../src/model/publicationAnnotations.ts';
import { buildLatexExport } from '../src/services/exportLatex.ts';
import { buildMifExport } from '../src/services/exportMif.ts';
import { buildSlaExport } from '../src/services/exportSla.ts';
import { buildXtgExport } from '../src/services/exportXtg.ts';
import { renderHtmlArticle } from '../src/services/exportHtml.ts';
import { renderJatsArticle } from '../src/services/exportJats.ts';
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createPublisherExportStylesheet,
  createPublisherPrintStylesheet,
  validatePublisherExportCss,
} from '../src/model/publisherExportStyle.ts';
import { resolvePublicationProfile } from '../src/model/publicationProfile.ts';
import { buildDocxExport } from '../src/services/exportDocx.ts';
import { buildEpubExport, buildEpubPublicationExport, splitVolumeXhtml } from '../src/services/exportEpub.ts';
import { buildPdfPrintDocument, pdfDocumentTitle } from '../src/services/exportPdf.ts';
import { buildPublisherHtmlPackage } from '../src/services/exportPublisherHtmlPackage.ts';
import { createVersionedTestManuscript } from './testManuscriptFixture.ts';
import { buildStandaloneHtmlExport } from '../src/services/exportStandaloneHtml.ts';
import { createAssetMetadata } from '../src/model/assets.ts';
import { clearMemoryAssetCache, putAssetPayload } from '../src/services/assetRepository.ts';
import { hasExpectedExchangeArtifactEnvelope } from '../src/services/exchangeArtifactInspection.ts';

test('standalone HTML embeds nested and repeated images with inline publisher CSS', async () => {
  clearMemoryAssetCache();
  const manuscript = createVersionedTestManuscript();
  manuscript.title = 'Árvíztűrő képes tanulmány';
  const bytes = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=', 'base64'));
  const asset = await createAssetMetadata(bytes, { id: 'inline-pixel', mediaType: 'image/png', fileName: 'ábra.png' });
  manuscript.assets = [asset];
  const image = (id: string) => ({
    id, type: 'image' as const, content: '',
    visual: { kind: 'image' as const, src: '', assetId: asset.id, mediaType: asset.mediaType, alt: 'Offline test pixel' },
  });
  manuscript.sections[0]!.children = [{
    id: 'nested-images', title: 'Nested images',
    blocks: [{ id: 'parent', type: 'paragraph', content: 'Nested image group', children: [image('one'), image('two')] }],
  }];
  await putAssetPayload(manuscript.id, asset.id, bytes);
  const profile = {
    ...resolvePublicationProfile(manuscript),
    exportStylesheet: createPublisherExportStylesheet('test.css', '.omi-scholarly-article { color: #123456; }', manuscript.updatedAt),
  };
  const before = JSON.stringify(manuscript);
  const result = await buildStandaloneHtmlExport(manuscript, profile);
  assert.equal(result.fileName, 'arvizturo-kepes-tanulmany.html');
  assert.equal(result.blob.type, 'text/html;charset=utf-8');
  assert.equal(await result.blob.text(), result.html);
  assert.match(result.html, /color: #123456/);
  assert.doesNotMatch(result.html, /<link|<script|src="media\//);
  const images = [...result.html.matchAll(/src="data:image\/png;base64,([^"]+)"/g)];
  assert.equal(images.length, 2);
  for (const image of images) assert.deepEqual(Buffer.from(image[1]!, 'base64'), Buffer.from(bytes));
  assert.equal(hasExpectedExchangeArtifactEnvelope('html', new TextEncoder().encode(result.html)), true);
  assert.equal(JSON.stringify(manuscript), before);
  await putAssetPayload(manuscript.id, asset.id, new Uint8Array([1]));
  await assert.rejects(buildStandaloneHtmlExport(manuscript, profile), /integrity/);
  clearMemoryAssetCache();
  await assert.rejects(buildStandaloneHtmlExport(manuscript, profile), /missing/);
});

test('standalone HTML rejects unresolved remote images while retaining legacy data images', async () => {
  const manuscript = createVersionedTestManuscript();
  manuscript.sections[0]!.blocks.push({
    id: 'external-image', type: 'image', content: '',
    visual: { kind: 'image', src: 'https://example.test/image.png', mediaType: 'image/png', alt: 'External image' },
  });
  await assert.rejects(buildStandaloneHtmlExport(manuscript), /Import remote images/);
  manuscript.sections[0]!.blocks.at(-1)!.visual = {
    kind: 'image', src: 'data:image/png;base64,aGVsbG8=', mediaType: 'image/png', alt: 'Legacy image',
  };
  assert.match((await buildStandaloneHtmlExport(manuscript)).html, /src="data:image\/png;base64,aGVsbG8="/);
});

test('HTML exchange envelopes accept complete documents and ZIPs while rejecting fragments and truncated output', async () => {
  const source = '<!doctype html><html><head><title>Test</title></head><body>Readable</body></html>';
  assert.equal(hasExpectedExchangeArtifactEnvelope('html', new TextEncoder().encode(source)), true);
  for (const invalid of [source.slice(0, -8), '<p>fragment</p>', 'plain text']) {
    assert.equal(hasExpectedExchangeArtifactEnvelope('html', new TextEncoder().encode(invalid)), false);
  }
  assert.equal(hasExpectedExchangeArtifactEnvelope('html', new Uint8Array([0xff])), false);
});

test('both PDF content modes float footnotes at anchors and preserve true endnotes', () => {
  const manuscript = createVersionedTestManuscript();
  const block = manuscript.sections[0]!.blocks[0]!;
  const marker = (noteId: string) => ({ type: 'omiNote', attrs: { noteId } });
  block.content = JSON.stringify({
    type: 'doc',
    content: [{ type: 'paragraph', content: [
      { type: 'text', text: 'FIRST_ANCHOR' }, marker('foot'),
      { type: 'text', text: ' repeated ' }, marker('foot'),
      marker('end'), marker('legacy'),
    ] }],
  });
  manuscript.annotations = [
    { id: 'end', type: 'note', targetBlockId: block.id, noteKind: 'endnote', body: 'TRUE_ENDNOTE_BODY', renderingHint: 'endnote' },
    { id: 'foot', type: 'note', targetBlockId: block.id, noteKind: 'footnote', body: 'FOOTNOTE_BODY <safe>', renderingHint: 'footnote' },
    { id: 'legacy', type: 'note', targetBlockId: block.id, body: 'LEGACY_FOOTNOTE_BODY', renderingHint: 'footnote' },
  ];
  const before = JSON.stringify(manuscript);
  for (const contentMode of ['publication', 'editorial'] as const) {
    for (const mode of ['print', 'interactive'] as const) {
      const html = buildPdfPrintDocument(manuscript, undefined, mode, contentMode);
      assert.match(html, /float: footnote/);
      assert.match(html, /id="note-foot" role="doc-footnote"/);
      assert.match(html, /id="note-legacy" role="doc-footnote"/);
      assert.match(html, /id="note-end" role="doc-endnote"/);
      assert.equal(html.split('FOOTNOTE_BODY &lt;safe&gt;').length - 1, 1);
      assert.equal(html.split('id="note-foot"').length - 1, 1);
      assert.ok(html.indexOf('FOOTNOTE_BODY') < html.indexOf('</p>', html.indexOf('FIRST_ANCHOR')));
      assert.doesNotMatch(html, /<li id="note-(?:foot|legacy)"/);
      if (mode === 'interactive') {
        assert.match(html, /href="#note-foot"/);
        assert.equal(html.split('id="noteref-foot"').length - 1, 1);
      } else {
        assert.doesNotMatch(html, /<a\b/);
      }
    }
  }
  assert.equal(JSON.stringify(manuscript), before);
  // Continuous HTML retains its navigable notes list.
  const web = renderHtmlArticle(manuscript).html;
  assert.match(web, /id="note-foot" role="doc-endnote"/);
  assert.doesNotMatch(web, /class="omi-page-footnote"/);
});

test('paged rendering emits only anchored footnotes and keeps unanchored notes available', () => {
  const manuscript = createVersionedTestManuscript();
  const root = manuscript.sections[0]!;
  root.children = [{
    id: 'nested-section', title: 'Nested', blocks: [{
      id: 'nested-block', type: 'paragraph',
      content: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [
        { type: 'text', text: 'NESTED_ANCHOR' },
        { type: 'omiNote', attrs: { noteId: 'nested-note' } },
      ] }] }),
    }],
  }];
  manuscript.annotations = [
    { id: 'nested-note', type: 'note', targetBlockId: 'nested-block', noteKind: 'footnote', body: 'NESTED_NOTE_BODY', renderingHint: 'footnote' },
    { id: 'unanchored', type: 'note', targetBlockId: 'nested-block', noteKind: 'footnote', body: 'UNANCHORED_NOTE_BODY', renderingHint: 'footnote' },
  ];
  const rendered = renderHtmlArticle(manuscript, undefined, { noteLayout: 'paged' });
  assert.match(rendered.html, /id="note-nested-note" role="doc-footnote"/);
  assert.match(rendered.html, /id="note-unanchored" role="doc-endnote"/);
  assert.equal(rendered.html.split('NESTED_NOTE_BODY').length - 1, 1);
});

test('DOCX export contains Word heading and named character styles', () => {
  const manuscript = createVersionedTestManuscript();
  const block = manuscript.sections[0]?.blocks[0];
  if (block) {
    block.content = JSON.stringify({
      type: 'doc',
      content: [{
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Normal ' },
          { type: 'text', text: 'emphasis', marks: [{ type: 'italic' }] },
        ],
      }],
    });
  }
  const result = buildDocxExport(manuscript);
  const entries = readStoreZipEntries(result.bytes);

  assert.equal(entries.has('[Content_Types].xml'), true);
  assert.equal(entries.has('word/document.xml'), true);
  assert.equal(entries.has('word/styles.xml'), true);

  const styles = new TextDecoder().decode(entries.get('word/styles.xml'));
  assert.match(styles, /w:styleId="Heading1"/);
  assert.match(styles, /w:outlineLvl w:val="0"/);
  assert.match(styles, /w:styleId="OMIEmphasis"/);
  assert.match(styles, /w:name w:val="OMI Emphasis"/);

  const document = new TextDecoder().decode(entries.get('word/document.xml'));
  assert.match(document, /w:rStyle w:val="OMIEmphasis"/);
});

test('DOCX export preserves semantic ruler tabs as Word tab runs', () => {
  const manuscript = createVersionedTestManuscript();
  const block = manuscript.sections[0]?.blocks[0];
  assert.ok(block);
  block.content = JSON.stringify({
    type: 'doc',
    content: [{
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Name' },
        { type: 'omiTab' },
        { type: 'text', text: 'Value' },
      ],
    }],
  });

  const result = buildDocxExport(manuscript);
  const entries = readStoreZipEntries(result.bytes);
  const document = new TextDecoder().decode(entries.get('word/document.xml'));
  assert.match(document, /<w:tab\/>/);
});

test('EPUB export contains EPUB 3 package essentials', () => {
  const manuscript = createVersionedTestManuscript();
  const result = buildEpubExport(manuscript);
  const entries = readStoreZipEntries(result.bytes);

  assert.equal(new TextDecoder().decode(entries.get('mimetype')), 'application/epub+zip');
  assert.equal(entries.has('META-INF/container.xml'), true);
  assert.equal(entries.has('EPUB/package.opf'), true);
  assert.equal(entries.has('EPUB/article.xhtml'), true);
  assert.equal(entries.has('EPUB/nav.xhtml'), true);

  const opf = new TextDecoder().decode(entries.get('EPUB/package.opf'));
  assert.match(opf, /<package[^>]+version="3.0"/);
  assert.match(opf, /properties="nav"/);
});

test('publisher HTML package bytes are reproducible for a committed revision', async () => {
  const manuscript = createVersionedTestManuscript();
  const profile = resolvePublicationProfile(manuscript);

  const first = await buildPublisherHtmlPackage(manuscript, profile);
  const second = await buildPublisherHtmlPackage(manuscript, profile);

  assert.equal(first.validForExport, true);
  assert.deepEqual(first.bytes, second.bytes);
});

test('PDF print document applies profile page settings and publisher print CSS in override order', () => {
  const manuscript = createVersionedTestManuscript();
  const base = resolvePublicationProfile(manuscript);
  const profile = {
    ...base,
    id: 'publisher:test-pdf',
    version: '2',
    rules: {
      ...base.rules,
      layout: {
        ...base.rules.layout,
        pageSize: 'Letter' as const,
        marginMm: { top: 18, right: 19, bottom: 20, left: 21 },
      },
      outputs: [...new Set([...base.rules.outputs, 'pdf' as const])],
    },
    exportStylesheet: createPublisherExportStylesheet(
      'journal.css',
      '.omi-scholarly-article { font-family: Georgia, serif; }',
      '2026-08-16T00:00:00Z',
    ),
    printStylesheet: createPublisherPrintStylesheet(
      'journal-print.css',
      '@page { margin: 12mm; }\n@media print { h2 { break-before: page; } }',
      '2026-08-16T00:00:00Z',
    ),
  };

  const html = buildPdfPrintDocument(manuscript, profile);

  assert.match(html, /meta name="omi-output-format" content="pdf-print"/);
  assert.match(html, /data-omi-pdf-mode="print"/);
  assert.match(html, /data-omi-pdf-content="publication"/);
  assert.match(html, /size: Letter/);
  assert.match(html, /margin: 18mm 19mm 20mm 21mm/);
  assert.match(html, /font-family: Georgia, serif/);
  assert.match(html, /@page \{ margin: 12mm; \}/);
  assert.match(html, /h2 \{ break-before: page; \}/);
  assert.ok(
    html.indexOf('margin: 18mm 19mm 20mm 21mm') <
      html.indexOf('@page { margin: 12mm; }'),
    'publisher print CSS must load after generated page defaults',
  );
});

test('PDF editorial view removes publication geometry while preserving semantic manuscript content', () => {
  const manuscript = createVersionedTestManuscript();
  const base = resolvePublicationProfile(manuscript);
  const profile = {
    ...base,
    id: 'publisher:test-editorial-pdf',
    version: '3',
    rules: {
      ...base.rules,
      layout: {
        ...base.rules.layout,
        pageSize: 'Letter' as const,
        marginMm: { top: 11, right: 12, bottom: 13, left: 14 },
      },
      outputs: [...new Set([...base.rules.outputs, 'pdf' as const])],
    },
    exportStylesheet: createPublisherExportStylesheet(
      'publisher-editorial-test.css',
      '.omi-scholarly-article { border: 17px solid magenta; }',
      '2026-09-06T00:00:00Z',
    ),
    printStylesheet: createPublisherPrintStylesheet(
      'publisher-editorial-test-print.css',
      '@page { margin: 3mm; }',
      '2026-09-06T00:00:00Z',
    ),
  };

  const publicationHtml = buildPdfPrintDocument(manuscript, profile, 'print', 'publication');
  const editorialHtml = buildPdfPrintDocument(manuscript, profile, 'print', 'editorial');

  assert.match(publicationHtml, /data-omi-pdf-content="publication"/);
  assert.match(publicationHtml, /size: Letter/);
  assert.match(publicationHtml, /border: 17px solid magenta/);
  assert.match(publicationHtml, /@page \{ margin: 3mm; \}/);

  assert.match(editorialHtml, /data-omi-pdf-content="editorial"/);
  assert.match(editorialHtml, /data-omi-print-style data-omi-pdf-content="editorial"/);
  assert.match(editorialHtml, /@page \{\s*size: auto;\s*margin: 20mm;/);
  assert.match(editorialHtml, /Test manuscript/);
  assert.doesNotMatch(editorialHtml, /size: Letter/);
  assert.doesNotMatch(editorialHtml, /border: 17px solid magenta/);
  assert.doesNotMatch(editorialHtml, /@page \{ margin: 3mm; \}/);
});

test('PDF variants remove hyperlinks from print output and retain them in interactive output', () => {
  const manuscript = createVersionedTestManuscript();
  const block = manuscript.sections[0]?.blocks[0];
  if (!block) throw new Error('PDF link test requires a text block.');
  block.content = JSON.stringify({
    type: 'doc',
    content: [{
      type: 'paragraph',
      content: [{
        type: 'text',
        text: 'Open Manuscript Initiative',
        marks: [{ type: 'omiLink', attrs: { href: 'https://openmanuscript.org' } }],
      }],
    }],
  });

  const base = resolvePublicationProfile(manuscript);
  const profile = {
    ...base,
    rules: {
      ...base.rules,
      outputs: [...new Set([...base.rules.outputs, 'pdf' as const])],
    },
  };

  const printHtml = buildPdfPrintDocument(manuscript, profile, 'print');
  const interactiveHtml = buildPdfPrintDocument(manuscript, profile, 'interactive');
  const editorialInteractiveHtml = buildPdfPrintDocument(manuscript, profile, 'interactive', 'editorial');

  assert.match(printHtml, /meta name="omi-output-format" content="pdf-print"/);
  assert.match(printHtml, /class="omi-pdf-output omi-pdf-mode-print omi-pdf-content-publication"/);
  assert.doesNotMatch(printHtml, /<a\b/i);

  assert.match(interactiveHtml, /meta name="omi-output-format" content="pdf-interactive"/);
  assert.match(interactiveHtml, /class="omi-pdf-output omi-pdf-mode-interactive omi-pdf-content-publication"/);
  assert.match(interactiveHtml, /href="https:\/\/openmanuscript\.org\/"/);
  assert.match(interactiveHtml, /body\[data-omi-pdf-mode="interactive"\] a\[href\]/);
  assert.match(editorialInteractiveHtml, /data-omi-pdf-content="editorial"/);
  assert.match(editorialInteractiveHtml, /href="https:\/\/openmanuscript\.org\/"/);
  assert.equal(pdfDocumentTitle(manuscript, 'print'), 'Test manuscript');
  assert.equal(pdfDocumentTitle(manuscript, 'interactive'), 'Test manuscript – interactive');
});

test('publisher CSS validator rejects markup escape from inline print style', () => {
  assert.match(
    validatePublisherExportCss('</style><script>alert(1)</script>') ?? '',
    /style tags/i,
  );
});

function readStoreZipEntries(bytes: Uint8Array): Map<string, Uint8Array> {
  const entries = new Map<string, Uint8Array>();
  const decoder = new TextDecoder();
  let offset = 0;

  while (offset + 30 <= bytes.length) {
    const view = new DataView(
      bytes.buffer,
      bytes.byteOffset + offset,
      bytes.byteLength - offset,
    );
    if (view.getUint32(0, true) !== 0x04034b50) break;
    const size = view.getUint32(18, true);
    const nameLength = view.getUint16(26, true);
    const extraLength = view.getUint16(28, true);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLength + extraLength;
    const name = decoder.decode(bytes.subarray(nameStart, nameStart + nameLength));
    entries.set(name, bytes.slice(dataStart, dataStart + size));
    offset = dataStart + size;
  }

  return entries;
}

test('public exports omit private annotation bodies and anchors without changing portable state', () => {
  const manuscript = createVersionedTestManuscript();
  const block = manuscript.sections[0].blocks[0];
  manuscript.annotations = [
    { id: 'public', type: 'note', targetBlockId: block.id, body: 'PUBLIC_NOTE_BODY', renderingHint: 'footnote' },
    { id: 'hidden', type: 'note', targetBlockId: block.id, body: 'PRIVATE_HIDDEN_BODY', renderingHint: 'hidden' },
    { id: 'editor', type: 'note', targetBlockId: block.id, body: 'PRIVATE_EDITOR_BODY', renderingHint: 'footnote', visibility: 'editor_only' },
    { id: 'author', type: 'note', targetBlockId: block.id, body: 'PRIVATE_AUTHOR_BODY', renderingHint: 'footnote', visibility: 'author_and_editor' },
    { id: 'origin', type: 'semantic', targetBlockId: block.id, targetText: 'omi:source-origin', body: 'author-declared:self-authored-outside-omi', renderingHint: 'hidden' },
  ];
  block.content = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [
    { type: 'text', text: 'PUBLIC_TEXT ' },
    ...manuscript.annotations.map((note) => ({ type: 'omiNote', attrs: {
      noteId: note.id, label: note.id === 'public' ? '1' : 'PRIVATE_MARKER_' + note.id,
    } })),
  ] }] });
  const before = JSON.stringify(manuscript);
  const projection = publicPublicationManuscript(manuscript);
  assert.deepEqual(projection.annotations.map((note) => note.id), ['public']);
  assert.doesNotMatch(projection.sections[0].blocks[0].content, /PRIVATE_MARKER/);
  const decoder = new TextDecoder();
  const zipText = (bytes: Uint8Array) => [...readStoreZipEntries(bytes).values()]
    .map((entry) => decoder.decode(entry)).join('\n');
  const outputs = {
    html: renderHtmlArticle(manuscript).html,
    pdf: buildPdfPrintDocument(manuscript),
    jats: renderJatsArticle(manuscript).xml,
    latex: buildLatexExport(manuscript).text,
    mif: buildMifExport(manuscript).text,
    sla: buildSlaExport(manuscript).text,
    xtg: buildXtgExport(manuscript).text,
    docx: zipText(buildDocxExport(manuscript).bytes),
    epub: zipText(buildEpubExport(manuscript).bytes),
  };
  for (const [format, rawOutput] of Object.entries(outputs)) {
    const output = rawOutput.replace(/\\_/g, '_');
    assert.doesNotMatch(output, /PRIVATE_(?:HIDDEN|EDITOR|AUTHOR|ORIGIN)_BODY|author-declared:self-authored-outside-omi|omi:source-origin|PRIVATE_MARKER/, format);
    assert.match(output, /PUBLIC_TEXT/, format);
    assert.match(output, /PUBLIC_NOTE_BODY/, format);
  }
  assert.equal(JSON.stringify(manuscript), before);
});


test('nested publication projection removes all private note anchors without editing manuscript state', () => {
  const manuscript = createVersionedTestManuscript();
  const nestedBlock = {
    id: 'nested-private-block',
    type: 'paragraph' as const,
    content: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [
      { type: 'text', text: 'PUBLISHABLE_NESTED_TEXT' },
      { type: 'omiNote', attrs: { noteId: 'nested-public', anchorId: 'public-anchor' } },
      { type: 'omiNote', attrs: { noteId: 'nested-private', anchorId: 'private-anchor', label: 'PRIVATE_INLINE_MARKER' } },
    ] }] }),
  };
  manuscript.sections[0]!.children = [{
    id: 'nested-section', title: 'Nested', blocks: [{
      id: 'nested-parent', type: 'paragraph', content: 'Visible parent',
      children: [nestedBlock],
    }],
  }];
  manuscript.annotations.push(
    { id: 'nested-public', type: 'note', targetBlockId: nestedBlock.id, body: 'PUBLIC_NESTED_NOTE', renderingHint: 'footnote' },
    { id: 'nested-private', type: 'note', targetBlockId: nestedBlock.id, body: 'PRIVATE_NESTED_BODY', renderingHint: 'hidden' },
  );
  const original = JSON.stringify(manuscript);
  const projection = publicPublicationManuscript(manuscript);
  const projected = projection.sections[0]!.children![0]!.blocks[0]!.children![0]!.content;
  assert.match(projected, /PUBLISHABLE_NESTED_TEXT/);
  assert.match(projected, /nested-public/);
  assert.doesNotMatch(projected, /nested-private|PRIVATE_INLINE_MARKER|private-anchor/);
  assert.deepEqual(projection.annotations.filter((note) => note.id.startsWith('nested-'))
    .map((note) => note.id), ['nested-public']);
  assert.doesNotMatch(JSON.stringify(projection), /PRIVATE_NESTED_BODY/);
  assert.equal(JSON.stringify(manuscript), original);
});

test('EPUB shared scholarly projection preserves public notes, formatting and nested navigation', () => {
  const manuscript = createVersionedTestManuscript();
  const block = manuscript.sections[0]!.blocks[0]!;
  block.content = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [
    { type: 'text', text: 'Italic phrase', marks: [{ type: 'italic' }] },
    { type: 'omiNote', attrs: { noteId: 'public-note' } },
  ] }] });
  manuscript.annotations = [{ id: 'public-note', type: 'note', targetBlockId: block.id, noteKind: 'footnote',
    body: 'Public scholarly note', renderingHint: 'footnote' }];
  manuscript.sections[0]!.children = [{ id: 'nested-epub', title: 'Nested chapter', blocks: [{ id: 'nested-epub-body', type: 'paragraph', content: 'Nested body' }] }];
  const result = buildEpubExport(manuscript), entries = readStoreZipEntries(result.bytes);
  const xhtml = new TextDecoder().decode(entries.get('EPUB/article.xhtml'));
  const nav = new TextDecoder().decode(entries.get('EPUB/nav.xhtml'));
  assert.match(xhtml, /<em>Italic phrase<\/em>/);
  assert.match(xhtml, /Public scholarly note/);
  assert.match(xhtml, /href="#note-public-note"/);
  assert.match(xhtml, /epub:type="noteref"/);
  assert.match(nav, /article\.xhtml#sec-nested-epub/);
  assert.ok(!result.semanticLosses.some(loss => loss.code === 'epub-semantic-projection-fallback'));
  assert.ok(!result.semanticLosses.some(loss => loss.code === 'note-not-preserved' && loss.targetId === 'public-note'));
});


test('volume EPUB splits semantic roots without losing cross-document note and reference links', () => {
  const xhtml = '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Book</title></head><body><article><header><h1>Book</h1></header><div class="article-body"><section id="sec-one"><p id="ref-one"><a href="#note-one">1</a> <a href="#sec-two">See two</a></p></section><section id="sec-two"><p>Second chapter</p></section></div><section id="notes"><ol><li id="note-one">Note <a href="#ref-one">Back</a></li></ol></section></article></body></html>';
  const roots = [{ id: 'sec-one', title: 'One' }, { id: 'sec-two', title: 'Two' }];
  const result = splitVolumeXhtml(xhtml, roots, 'hu', 'Book');
  assert.deepEqual(result.documents.map(d => d.href), ['article.xhtml', 'chapter-1.xhtml', 'chapter-2.xhtml', 'back.xhtml']);
  assert.equal(result.targets.get('note-one'), 'back.xhtml');
  assert.match(result.documents[1]!.xhtml, /href="back\.xhtml#note-one"/);
  assert.match(result.documents[1]!.xhtml, /href="chapter-2\.xhtml#sec-two"/);
  assert.match(result.documents[3]!.xhtml, /href="chapter-1\.xhtml#ref-one"/);
  assert.doesNotMatch(result.documents[1]!.xhtml, /Second chapter/);
  assert.throws(() => splitVolumeXhtml(xhtml.replace('#note-one', '#missing'), roots, 'hu', 'Book'), /Unresolved/);
  assert.throws(() => splitVolumeXhtml(xhtml, roots.slice(0, 1), 'hu', 'Book'), /boundaries/);
  assert.throws(() => splitVolumeXhtml(xhtml.replace('id="note-one"', 'id="sec-two"'), roots, 'hu', 'Book'), /Ambiguous/);
});


test('OMP volume publication EPUB packages chapter XHTML, exact identifiers and raster cover', async () => {
  const { createVolumeFromOmpHandoff } = await import('../src/integrations/omp/importOmpVolume.ts');
  const { getPublicationMatter } = await import('../src/model/publicationMatter.ts');
  const source = createVolumeFromOmpHandoff({
    protocol: 'omi-integration/1', profile: 'omi-integration/1/omp', kind: 'volume',
    installation: { installationId: 'press-1' }, context: { externalId: '1' },
    volume: { externalId: '3', publicationExternalId: '4', primaryLocale: 'hu', title: { hu: 'Book' } },
    doi: '10.1234/book', workType: 'edited-volume', mode: 'chapters',
    contributors: [{ externalId: '8', name: { given: 'Ada', family: 'Author' } }],
    chapters: [
      { externalId: '11', publicationExternalId: '4', sequence: 1, title: { hu: 'One' }, contributorExternalIds: ['8'], doi: '10.1234/chapter-one' },
      { externalId: '12', publicationExternalId: '4', sequence: 2, title: { hu: 'Two' }, contributorExternalIds: ['8'], doi: '10.1234/chapter-two' },
    ],
    sources: [
      { chapterExternalId: '11', sourceDocument: { kind: 'docx', fileExternalId: '21', paragraphs: [{ text: 'Chapter one body' }] } },
      { chapterExternalId: '12', sourceDocument: { kind: 'docx', fileExternalId: '22', paragraphs: [{ text: 'Chapter two body' }] } },
    ],
    publicationMatter: { publisher: 'Press', series: { title: { hu: 'Series' } },
      formats: [{ physical: false, identifiers: [{ type: '15', value: '9789630000025' }] }] },
  }, 'hu');
  const bytes = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=', 'base64'));
  const asset = await createAssetMetadata(bytes, { id: 'epub-cover', mediaType: 'image/png', fileName: 'cover.png' });
  source.assets = [asset];
  const front = getPublicationMatter(source)!.pages.find(p => p.kind === 'front-cover')!;
  front.enabled = true; front.image = { assetId: asset.id, alt: 'Book cover', fit: 'contain' };
  await putAssetPayload(source.id, asset.id, bytes);
  const before = JSON.stringify(source);
  const result = await buildEpubPublicationExport(source);
  const { checkScholarlyEpub } = await import('./checkScholarlyEpub.ts');
  checkScholarlyEpub(result.bytes);
  const entries = readStoreZipEntries(result.bytes), read = (name: string) => new TextDecoder().decode(entries.get(name));
  assert.match(read('EPUB/chapter-1.xhtml'), /Chapter one body/);
  assert.match(read('EPUB/chapter-1.xhtml'), /10\.1234\/chapter-one/);
  assert.doesNotMatch(read('EPUB/chapter-1.xhtml'), /Chapter two body|chapter-two/);
  assert.match(read('EPUB/chapter-2.xhtml'), /10\.1234\/chapter-two/);
  assert.match(read('EPUB/package.opf'), /urn:isbn:9789630000025/);
  assert.match(read('EPUB/package.opf'), /https:\/\/doi\.org\/10\.1234\/book/);
  assert.match(read('EPUB/package.opf'), /properties="cover-image"/);
  assert.match(read('EPUB/article.xhtml'), /alt="Book cover"/);
  assert.match(read('EPUB/nav.xhtml'), /chapter-1\.xhtml#sec-/);
  assert.match(read('EPUB/nav.xhtml'), /chapter-2\.xhtml#sec-/);
  assert.equal(JSON.stringify(source), before);
  await putAssetPayload(source.id, asset.id, new Uint8Array([1]));
  await assert.rejects(buildEpubPublicationExport(source), /integrity/);
  clearMemoryAssetCache();
});

test('publication formats omit source bytes while retaining the linked result and ordinary listings', () => {
  const manuscript = createVersionedTestManuscript();
  const code = (hidden: boolean) => ({
    type: 'codeBlock', attrs: { language: 'python', omiHideFromPublication: hidden },
    content: [{ type: 'text', text: hidden ? 'OmitSourceMarker' : 'VisibleListing' }],
  });
  const doc = (...content: unknown[]) => JSON.stringify({ type: 'doc', content });
  const section = manuscript.sections[0]!;
  section.blocks = [
    { id: 'hidden-code', type: 'paragraph', content: doc(code(true)) },
    { id: 'result', type: 'table', content: '', visual: { kind: 'table', sourceCodeBlockId: 'hidden-code', sourceCodeDigest: 'PrivateCodeDigest',
      resultHistory: { current: { actor: 'PrivateEditorName', action: 'updated', at: '2026-01-01T10:00:00.000Z' },
        previous: [{ cells: [['PrivatePastValue']] }] },
      headerRows: 1, cells: [['Category', 'Total'], ['Letters', '597']] } },
    { id: 'mixed', type: 'paragraph', content: doc(code(true), code(false)) },
  ];
  const before = JSON.stringify(manuscript);
  const projected = publicPublicationManuscript(manuscript);
  assert.deepEqual(projected.sections[0]!.blocks.map(block => block.id), ['result', 'mixed']);
  assert.doesNotMatch(JSON.stringify(projected.sections), /OmitSourceMarker|sourceCodeBlockId|PrivateCodeDigest|sourceCodeDigest|PrivateEditorName|PrivatePastValue|resultHistory/);
  const zipText = (bytes: Uint8Array) => [...readStoreZipEntries(bytes).values()]
    .map(entry => new TextDecoder().decode(entry)).join('\n');
  const outputs = {
    html: renderHtmlArticle(manuscript).html, pdf: buildPdfPrintDocument(manuscript),
    jats: renderJatsArticle(manuscript).xml, latex: buildLatexExport(manuscript).text,
    docx: zipText(buildDocxExport(manuscript).bytes), odt: zipText(buildOdtExport(manuscript).bytes),
    epub: zipText(buildEpubExport(manuscript).bytes), idml: zipText(buildIdmlExport(manuscript).bytes),
    mif: buildMifExport(manuscript).text, sla: buildSlaExport(manuscript).text, xtg: buildXtgExport(manuscript).text,
  };
  for (const [format, output] of Object.entries(outputs)) {
    assert.doesNotMatch(output, /OmitSourceMarker|sourceCodeBlockId|PrivateCodeDigest|sourceCodeDigest|PrivateEditorName|PrivatePastValue|resultHistory/, format);
    assert.match(output, /VisibleListing/, format);
    assert.match(output, /Letters/, format);
  }
  assert.equal(JSON.stringify(manuscript), before);
});

test('excluding a source inside a nested section retains its child blocks and siblings', () => {
  const manuscript = createVersionedTestManuscript();
  const child = { id: 'retained', type: 'paragraph', content: 'Keep this text' };
  const sibling = { id: 'sibling', type: 'paragraph', content: 'Other text' };
  manuscript.sections[0]!.children = [{ id: 'nested', title: 'Nested', blocks: [{
    id: 'source', type: 'paragraph', content: JSON.stringify({ type: 'doc', content: [
      { type: 'codeBlock', attrs: { omiHideFromPublication: true }, content: [{ type: 'text', text: 'hidden' }] },
    ] }), children: [child],
  }, sibling] }];
  const published = publicPublicationManuscript(manuscript);
  assert.deepEqual(published.sections[0]!.children![0]!.blocks, [child, sibling]);
  assert.equal(publicPublicationManuscript(published), published);
  assert.equal(manuscript.sections[0]!.children![0]!.blocks[0]!.id, 'source');
});
