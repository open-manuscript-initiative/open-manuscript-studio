import assert from 'node:assert/strict';
import test from 'node:test';

import {
  MAX_VIVLIOSTYLE_HTML_BYTES,
  MAX_VIVLIOSTYLE_PDF_BYTES,
  PdfOutputMemoryUnavailableError,
  readRenderedPdf,
  renderVivliostylePdfLocally,
  writeOfflinePdfSource,
  type VivliostyleRenderTiming,
  renderVivliostylePdf,
  validateVivliostyleHtmlInput,
  withOfflinePdfPolicy,
} from '../server/dist/services/vivliostylePdfRenderer.js';

test('Vivliostyle PDF source accepts self-contained resources and interactive links', () => {
  const html = `<!doctype html>
<html><head><style>
figure { background-image: url("data:image/svg+xml;base64,PHN2Zy8+"); }
</style></head><body>
<a href="https://doi.org/10.1234/example">DOI</a>
<img src="data:image/png;base64,iVBORw0KGgo=" alt="Example">
</body></html>`;

  assert.equal(validateVivliostyleHtmlInput(html), undefined);
});

test('Vivliostyle PDF source rejects active markup and remote subresources', () => {
  assert.match(
    validateVivliostyleHtmlInput('<html><body><script>alert(1)</script></body></html>') ?? '',
    /active/i,
  );
  assert.match(
    validateVivliostyleHtmlInput('<html><body><img src="https://example.test/image.png"></body></html>') ?? '',
    /non-embedded resource/i,
  );
  assert.match(
    validateVivliostyleHtmlInput('<style>@import "https://example.test/style.css";</style>') ?? '',
    /import/i,
  );
  assert.match(
    validateVivliostyleHtmlInput('<style>body{background:url(../secret.png)}</style>') ?? '',
    /non-embedded resource/i,
  );
});

test('PDF resource checks also reject unquoted HTML, SVG and srcset URLs', () => {
  for (const html of [
    '<img src=https://127.0.0.1/secret>',
    '<video poster=https://169.254.169.254/latest/meta-data/>',
    '<svg><image href=https://example.test/private></image></svg>',
    '<img srcset=https://example.test/image.png>',
  ]) {
    assert.match(validateVivliostyleHtmlInput(html) ?? '', /non-embedded/i, html);
  }
  assert.equal(
    validateVivliostyleHtmlInput('<img src=data:image/png;base64,iVBORw0KGgo=>'),
    undefined,
  );
});

test('PDF renderer policy precedes author-controlled content and forbids network loads', () => {
  const source = '<!doctype html><html><head><style>body{color:black}</style></head><body><p>Hello</p></body></html>';
  const protectedHtml = withOfflinePdfPolicy(source);
  assert.ok(protectedHtml.indexOf('Content-Security-Policy') < protectedHtml.indexOf('<style>'));
  assert.match(protectedHtml, /default-src 'none'/);
  assert.match(protectedHtml, /img-src data:/);
  assert.match(protectedHtml, /font-src data:/);
  assert.match(protectedHtml, /style-src 'unsafe-inline'/);
  assert.match(protectedHtml, /connect-src 'none'/);

  const fragment = withOfflinePdfPolicy('<p>Hello</p>');
  assert.ok(fragment.indexOf('Content-Security-Policy') < fragment.indexOf('<p>'));
});

test('Vivliostyle PDF source enforces the HTML size boundary', () => {
  const oversized = 'x'.repeat(MAX_VIVLIOSTYLE_HTML_BYTES + 1);
  assert.match(validateVivliostyleHtmlInput(oversized) ?? '', /limit/i);
});

test('chunked local HTML staging preserves exact UTF-8 bytes and offline CSP', async t => {
  const { mkdtemp, readFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const directory = await mkdtemp(join(tmpdir(), 'omi-render-source-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  // The head suffix crosses an exact chunk boundary inside a surrogate pair.
  const large = '<!doctype html><html><head>' + 'x'.repeat(256 * 1024 - 1) + '😀árvíztűrő' +
    'x'.repeat(256 * 1024) + '</head><body>test</body></html>';
  const cases = ['<p>árvíztűrő 😀</p>', large,
    '<!doctype html>' + 'x'.repeat(256 * 1024 - 1) + '😀' + 'x'.repeat(256 * 1024),
    '<img src="data:image/png;base64,abc"><head>' + 'á'.repeat(300 * 1024) + '</head>'];
  for (const [index, html] of cases.entries()) {
    const path = join(directory, 'source-' + index + '.html');
    await writeOfflinePdfSource(path, html);
    assert.deepEqual(await readFile(path), Buffer.from(withOfflinePdfPolicy(html), 'utf8'));
    await assert.rejects(writeOfflinePdfSource(path, 'must not overwrite'), { code: 'EEXIST' });
  }
});

test('PDF output reader checks file bounds and local memory before allocating', async t => {
  const { mkdtemp, writeFile, truncate, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const directory = await mkdtemp(join(tmpdir(), 'omi-render-output-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'test.pdf');
  const bytes = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(1024 * 1024 + 17, 0x61), Buffer.from('\n%%EOF\n')]);
  await writeFile(path, bytes);
  let asked = 0;
  await assert.rejects(readRenderedPdf(path, size => { asked = size; return false; }), PdfOutputMemoryUnavailableError);
  assert.equal(asked, bytes.length);
  assert.deepEqual(await readRenderedPdf(path, size => size === bytes.length), bytes);
  await truncate(path, MAX_VIVLIOSTYLE_PDF_BYTES + 1);
  await assert.rejects(readRenderedPdf(path, () => { assert.fail('oversized file must fail before admission'); }), /valid PDF artifact/);
  await writeFile(path, 'not a pdf');
  await assert.rejects(readRenderedPdf(path), /valid PDF artifact/);
  await assert.rejects(readRenderedPdf(directory), /valid PDF artifact/);
});

if (process.env.OMI_RUN_VIVLIOSTYLE_SMOKE === '1') {
  test('real local renderer reports six reconciled phases after cleanup', async () => {
    const source = '<!doctype html><html><head><style>@page{size:A5}</style></head><body><p>Renderer timing specimen.</p></body></html>';
    const timings: VivliostyleRenderTiming[] = [];
    for (let index = 0; index < 2; index++) {
      const pdf = await renderVivliostylePdfLocally(source, {
        canAllocate: bytes => bytes > 5 && bytes <= MAX_VIVLIOSTYLE_PDF_BYTES,
        recordTiming: value => { timings.push(value); },
      });
      assert.equal(Buffer.from(pdf.bytes.subarray(0, 5)).toString(), '%PDF-');
    }
    assert.equal(timings.length, 2);
    assert.equal(timings[1]!.versionPromiseReused, true);
    for (const timing of timings) {
      assert.equal(timing.protocol, 'omi-render-phases/1');
      const phases = [timing.validationMs, timing.versionCheckMs, timing.inputStagingMs,
        timing.cliBuildMs, timing.outputReadMs, timing.cleanupMs];
      assert.ok(phases.every(ms => Number.isSafeInteger(ms) && ms >= 0));
      assert.ok(Math.abs(phases.reduce((a, b) => a + b, 0) - timing.totalMs) <= 4);
      assert.ok(timing.cliBuildMs > 0);
    }
    let reported = false;
    await assert.rejects(renderVivliostylePdfLocally(source, {
      canAllocate: () => false, recordTiming: () => { reported = true; },
    }), PdfOutputMemoryUnavailableError);
    assert.equal(reported, false);
  });

  test('an inserted styled page occupies exactly one real PDF sheet and deletion closes the gap', async () => {
    const { renderStyleBasedHtml, clonePublicationStyleTemplate, clonePublicationPublisherTemplate } = await import('../src/services/publicationStyleExport.ts');
    const { capturePublicationPageStyle } = await import('../src/model/publicationPageStyles.ts');
    const { resolvePublicationProfile } = await import('../src/model/publicationProfile.ts');
    const { createTestManuscript } = await import('./testManuscriptFixture.ts');
    const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const manuscript = createTestManuscript();
    manuscript.abstract = ''; manuscript.keywords = []; manuscript.annotations = []; manuscript.bibliographicRecords = [];
    const rich = (text: string) => JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
    manuscript.sections = [{ id: 's', title: '', blocks: [
      { id: 'before', type: 'paragraph', content: rich('BEFORE_INSERT') },
      { id: 'after', type: 'paragraph', content: rich('AFTER_INSERT') },
    ] }];
    const style = clonePublicationStyleTemplate(); style.fonts.body.family = 'serif'; style.runningHeaders.enabled = false;
    const plate = capturePublicationPageStyle(style, 'plate', 'Plate'); plate.page.width = 180; plate.page.height = 200;
    const identity = clonePublicationPublisherTemplate(); identity.display.firstPageBranding = false; identity.display.firstPageLegalBlock = false;
    const directory = await mkdtemp(join(tmpdir(), 'omi-inserted-pages-'));
    try {
      for (const inserted of ['before', 'after', 'end', 'none'] as const) {
        style.pageStyles = { version: 1, styles: [plate], sections: [], pages: [],
          insertions: inserted === 'none' ? [] : [{ id: 'blank', styleId: 'plate', ...(inserted === 'before' ? { beforeBlockId: 'after' } : { afterBlockId: inserted === 'after' ? 'before' : 'after' }) }] };
        const html = await renderStyleBasedHtml(manuscript, resolvePublicationProfile(manuscript), 'print', { style, identity });
        const artifact = await renderVivliostylePdf(html);
        const path = join(directory, `${inserted}.pdf`); await writeFile(path, artifact.bytes);
        const { stdout } = await promisify(execFile)(process.env.PDFTOTEXT_BIN || 'pdftotext', ['-bbox', path, '-']);
        const pages = [...stdout.matchAll(/<page\b([^>]*)>([\s\S]*?)<\/page>/g)];
        const before = pages.findIndex((page) => page[2]!.includes('>BEFORE_INSERT</word>'));
        const after = pages.findIndex((page) => page[2]!.includes('>AFTER_INSERT</word>'));
        assert.ok(before >= 0); assert.equal(after - before, inserted === 'before' || inserted === 'after' ? 2 : 0);
        if (inserted === 'end') assert.equal(pages.length, after + 2, 'exactly one final blank sheet');
        if (inserted !== 'none') {
          const blank = pages[inserted === 'end' ? after + 1 : before + 1]!;
          assert.ok(Math.abs(Number(blank[1]!.match(/width="([^"]+)"/)![1]) - 180 * 72 / 25.4) < 1);
          assert.ok(Math.abs(Number(blank[1]!.match(/height="([^"]+)"/)![1]) - 200 * 72 / 25.4) < 1);
          assert.doesNotMatch(blank[2]!, /BEFORE_INSERT|AFTER_INSERT/);
        }
      }
    } finally { await rm(directory, { recursive: true, force: true }); }
  });

  test('PDF footnotes stay below their anchors on two different pages', async () => {
    const { buildPdfPrintDocument } = await import('../src/services/exportPdf.ts');
    const { createTestManuscript } = await import('./testManuscriptFixture.ts');
    const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const execute = promisify(execFile);
    const manuscript = createTestManuscript();
    manuscript.abstract = '';
    manuscript.keywords = [];
    manuscript.sections[0]!.blocks = ['ONE', 'TWO'].map((id) => ({
      id, type: 'paragraph' as const,
      content: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [
        { type: 'text', text: 'ANCHOR_' + id },
        { type: 'omiNote', attrs: { noteId: id } },
      ] }] }),
    }));
    manuscript.annotations = ['ONE', 'TWO'].map((id) => ({
      id, type: 'note', noteKind: 'footnote', targetBlockId: id,
      body: 'FOOTNOTE_' + id, renderingHint: 'footnote',
    }));
    const directory = await mkdtemp(join(tmpdir(), 'omi-footnote-layout-'));
    try {
      for (const contentMode of ['publication', 'editorial'] as const) {
        const html = buildPdfPrintDocument(manuscript, undefined, 'print', contentMode)
          .replace('</head>', '<style>#block-TWO { break-before: page; }</style></head>');
        const artifact = await renderVivliostylePdf(html);
        const path = join(directory, contentMode + '.pdf');
        await writeFile(path, artifact.bytes);
        const { stdout } = await execute(process.env.PDFTOTEXT_BIN || 'pdftotext', ['-bbox', path, '-']);
        const pages = [...stdout.matchAll(/<page\b([^>]*)>([\s\S]*?)<\/page>/g)];
        for (const id of ['ONE', 'TWO']) {
          const pageIndex = pages.findIndex((page) => page[2]!.includes('>ANCHOR_' + id + '</word>'));
          assert.ok(pageIndex >= 0, 'Missing anchor ' + id);
          const page = pages[pageIndex]!;
          const words = [...page[2]!.matchAll(/<word\b([^>]*)>([^<]*)<\/word>/g)];
          const anchor = words.find((word) => word[2] === 'ANCHOR_' + id)!;
          const note = words.find((word) => word[2] === 'FOOTNOTE_' + id);
          assert.ok(note, 'Footnote must share its anchor page: ' + id);
          const y = (attributes: string) => Number(attributes.match(/yMin="([^"]+)"/)![1]);
          const height = Number(page[1]!.match(/height="([^"]+)"/)![1]);
          assert.ok(y(note[1]!) > y(anchor[1]!));
          assert.ok(y(note[1]!) > height * .65, 'Footnote must be at the foot of the page');
          assert.equal(stdout.split('>FOOTNOTE_' + id + '</word>').length - 1, 1);
        }
        assert.notEqual(
          pages.findIndex((page) => page[2]!.includes('>ANCHOR_ONE</word>')),
          pages.findIndex((page) => page[2]!.includes('>ANCHOR_TWO</word>')),
        );
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test('section headers, opening-page suppression and a physical-page master survive real PDF pagination', async () => {
    const { renderStyleBasedHtml, clonePublicationStyleTemplate, clonePublicationPublisherTemplate } = await import('../src/services/publicationStyleExport.ts');
    const { capturePublicationPageStyle } = await import('../src/model/publicationPageStyles.ts');
    const { resolvePublicationProfile } = await import('../src/model/publicationProfile.ts');
    const { createPublicationMatter, PUBLICATION_MATTER_EXTENSION } = await import('../src/model/publicationMatter.ts');
    const { createTestManuscript } = await import('./testManuscriptFixture.ts');
    const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const manuscript = createTestManuscript();
    manuscript.abstract = ''; manuscript.keywords = []; manuscript.annotations = []; manuscript.bibliographicRecords = [];
    const block = (id: string, text: string) => ({ id, type: 'paragraph', content: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] }) });
    manuscript.sections = [
      { id: 'alpha', title: 'Alpha', blocks: [block('A1', 'ALPHA_START'), block('A2', 'ALPHA_CONT'), block('A3', 'PLATE_BODY')] },
      { id: 'beta', title: 'Beta', blocks: [block('B1', 'BETA_BODY')] },
    ];
    const matter = createPublicationMatter(manuscript);
    matter.pages.find((page) => page.kind === 'half-title')!.enabled = true;
    manuscript.extensions = { ...manuscript.extensions, [PUBLICATION_MATTER_EXTENSION]: matter };
    const style = clonePublicationStyleTemplate();
    style.fonts.body.family = 'serif';
    const plate = capturePublicationPageStyle(style, 'plate', 'Plate');
    plate.page.width = 180; plate.page.margins.top = 35; plate.showFirstPage = true;
    plate.runningHeaders.odd.left = plate.runningHeaders.even.left = 'PLATE_HEADER';
    const alpha = structuredClone(style.runningHeaders), beta = structuredClone(style.runningHeaders);
    alpha.odd.left = alpha.even.left = 'ALPHA_HEADER'; beta.odd.left = beta.even.left = 'BETA_HEADER';
    style.pageStyles = { version: 1, styles: [plate], sections: [
      { sectionId: 'alpha', startNewPage: true, runningHeaders: alpha, showFirstPage: false },
      { sectionId: 'beta', startNewPage: true, runningHeaders: beta, showFirstPage: true },
    ], pages: [{ from: 4, to: 4, styleId: 'plate' }] };
    const identity = clonePublicationPublisherTemplate();
    identity.display.firstPageBranding = false; identity.display.firstPageLegalBlock = false;
    const html = (await renderStyleBasedHtml(manuscript, resolvePublicationProfile(manuscript), 'print', { style, identity }))
      .replace('</head>', '<style>#block-A2,#block-A3{break-before:page}</style></head>');
    const directory = await mkdtemp(join(tmpdir(), 'omi-section-page-styles-'));
    try {
      const artifact = await renderVivliostylePdf(html);
      const path = join(directory, 'issue.pdf'); await writeFile(path, artifact.bytes);
      const { stdout } = await promisify(execFile)(process.env.PDFTOTEXT_BIN || 'pdftotext', ['-bbox', path, '-']);
      const pages = [...stdout.matchAll(/<page\b([^>]*)>([\s\S]*?)<\/page>/g)];
      const find = (word: string) => { const page = pages.find((item) => item[2]!.includes(`>${word}</word>`)); assert.ok(page, `Missing PDF marker: ${word}`); return page; };
      assert.doesNotMatch(find('ALPHA_START')[2]!, /ALPHA_HEADER/);
      assert.match(find('ALPHA_CONT')[2]!, /ALPHA_HEADER/);
      assert.match(find('BETA_BODY')[2]!, /BETA_HEADER/);
      const platePage = find('PLATE_BODY'); assert.match(platePage[2]!, /PLATE_HEADER/);
      assert.ok(Math.abs(Number(platePage[1]!.match(/width="([^"]+)"/)![1]) - 180 * 72 / 25.4) < 1);
      const plateWord = [...platePage[2]!.matchAll(/<word\b([^>]*)>([^<]*)<\/word>/g)].find((word) => word[2] === 'PLATE_BODY')!;
      assert.ok(Number(plateWord[1]!.match(/yMin="([^"]+)"/)![1]) >= 35 * 72 / 25.4 - 1);
    } finally { await rm(directory, { recursive: true, force: true }); }
  });

  // Render actual paged PDF artifacts, not just the print HTML. These
  // acceptance contracts stay visible as TODO until the production renderer
  // demonstrates the expected multi-page behaviour; strict mode blocks on them.
  test('F04 and T04: rendered page continuity and non-overlap contracts', async t => {
    const { buildPdfPrintDocument } = await import('../src/services/exportPdf.ts');
    const { createTestManuscript } = await import('./testManuscriptFixture.ts');
    const { createTableBlock } = await import('../src/model/visualBlocks.ts');
    const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const execute = promisify(execFile);
    const strict = process.env.OMI_FORMATTING_STRICT === '1';
    const directory = await mkdtemp(join(tmpdir(), 'omi-rendered-formatting-'));
    const fresh = () => {
      const manuscript = createTestManuscript();
      manuscript.abstract = ''; manuscript.keywords = []; manuscript.annotations = [];
      manuscript.bibliographicRecords = [];
      return manuscript;
    };
    type Word = { text: string; xMin: number; yMin: number; xMax: number; yMax: number };
    async function extractPages(html: string, name: string): Promise<Word[][]> {
      const result = await renderVivliostylePdf(html);
      assert.equal(new TextDecoder().decode(result.bytes.subarray(0, 5)), '%PDF-');
      const path = join(directory, name + '.pdf');
      await writeFile(path, result.bytes);
      const { stdout } = await execute(process.env.PDFTOTEXT_BIN || 'pdftotext', ['-bbox', path, '-']);
      const pages = [...stdout.matchAll(/<page\b[^>]*>([\s\S]*?)<\/page>/g)].map(page =>
        [...page[1]!.matchAll(/<word\b([^>]*)>([^<]*)<\/word>/g)].map(word => {
          const number = (attribute: string) => {
            const value = Number(word[1]!.match(new RegExp(attribute + '="([^"]+)"'))?.[1]);
            assert.ok(Number.isFinite(value), 'Missing word bounding box ' + attribute);
            return value;
          };
          return { text: word[2]!, xMin: number('xMin'), yMin: number('yMin'), xMax: number('xMax'), yMax: number('yMax') };
        }));
      assert.ok(pages.length > 0);
      return pages;
    }
    const locate = (pages: Word[][], token: string) => pages.flatMap((words, page) => words.filter(word => word.text === token).map(word => ({ ...word, page })));
    const rich = (text: string) => JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
    try {
      await t.test('F04 long note retains all unique words, continues to another sheet and never covers body text', {
        todo: strict ? false : 'Long-note page splitting and overlap are open rendered-PDF acceptance criteria',
      }, async () => {
        const manuscript = fresh();
        const tokens = Array.from({ length: 260 }, (_, index) => 'NOTE' + String(index + 1).padStart(4, '0'));
        const bodyTokens = Array.from({ length: 60 }, (_, index) => 'BODY' + String(index + 1).padStart(4, '0'));
        manuscript.sections = [{ id: 'note-section', title: 'Long footnote', blocks: [
          { id: 'anchor', type: 'paragraph', content: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'NOTEANCHOR' }, { type: 'omiNote', attrs: { noteId: 'long-note' } }] }] }) },
          ...bodyTokens.map((token, index) => ({ id: 'body-' + index, type: 'paragraph' as const, content: rich(token + ' Ordinary body paragraph.') })),
        ] }];
        const paragraphs = Array.from({ length: 26 }, (_, index) => tokens.slice(index * 10, index * 10 + 10).map(token => token + ' footnote material with a sufficiently long source citation.').join(' '));
        manuscript.annotations = [{ id: 'long-note', type: 'note', noteKind: 'footnote', targetBlockId: 'anchor', body: paragraphs.join('\n'), renderingHint: 'footnote',
          bodyContent: JSON.stringify({ type: 'doc', content: paragraphs.map(text => ({ type: 'paragraph', content: [{ type: 'text', text }] })) }) }];
        const pages = await extractPages(buildPdfPrintDocument(manuscript), 'long-note');
        const first = locate(pages, tokens[0]!);
        const last = locate(pages, tokens.at(-1)!);
        const anchor = locate(pages, 'NOTEANCHOR');
        assert.equal(anchor.length, 1);
        assert.equal(first.length, 1);
        assert.equal(last.length, 1);
        assert.equal(first[0]!.page, anchor[0]!.page, 'The beginning of the note belongs on its anchor page');
        assert.ok(last[0]!.page > first[0]!.page, 'The note must continue across pages');
        assert.ok(first[0]!.yMin > anchor[0]!.yMax);
        let previousPage = -1;
        for (const token of tokens) {
          const matches = locate(pages, token);
          assert.equal(matches.length, 1, token + ' was lost or duplicated');
          assert.ok(matches[0]!.page >= previousPage, token + ' appears out of order');
          previousPage = matches[0]!.page;
        }
        for (const token of bodyTokens) assert.equal(locate(pages, token).length, 1, token + ' was lost or duplicated');
        for (const words of pages) {
          const body = words.filter(word => /^BODY\d{4}$/.test(word.text) || word.text === 'NOTEANCHOR');
          const note = words.filter(word => /^NOTE\d{4}$/.test(word.text));
          if (body.length && note.length) assert.ok(Math.max(...body.map(w => w.yMax)) <= Math.min(...note.map(w => w.yMin)) + .5, 'Body and note vertical bounds overlap');
        }
      });
      await t.test('T04 repeated header and 85 table rows survive PDF pagination without loss, duplicates or reordered cells', {
        todo: strict ? false : 'Multi-page table header repetition and row pagination must be verified in the real renderer',
      }, async () => {
        const manuscript = fresh();
        const rows = Array.from({ length: 85 }, (_, index) => ['ROW' + String(index + 1).padStart(3, '0'), 'VALUE' + String(index + 1).padStart(3, '0')]);
        manuscript.sections = [{ id: 'table-section', title: 'Long table', blocks: [
          createTableBlock([['TABLEHEADER', 'VALUEHEADER'], ...rows], { headerRows: 1 }, 'multipage-table'),
        ] }];
        const pages = await extractPages(buildPdfPrintDocument(manuscript), 'long-table');
        const dataPages = pages.map((words, page) => ({ words, page })).filter(({ words }) => words.some(word => /^ROW\d{3}$/.test(word.text)));
        assert.ok(dataPages.length >= 2, 'The fixture must span at least two pages');
        let previousPage = -1;
        for (const [label, value] of rows) {
          const left = locate(pages, label!);
          const right = locate(pages, value!);
          assert.equal(left.length, 1, label + ' was lost or duplicated');
          assert.equal(right.length, 1, value + ' was lost or duplicated');
          assert.equal(left[0]!.page, right[0]!.page, 'Table row was split');
          assert.ok(left[0]!.page >= previousPage, 'Row order changed');
          assert.ok(Math.abs(left[0]!.yMin - right[0]!.yMin) < 2, 'Cell baselines do not align');
          assert.ok(left[0]!.xMax <= right[0]!.xMin, 'Cell bounding boxes overlap');
          previousPage = left[0]!.page;
        }
        for (const { words } of dataPages) {
          const header = words.filter(word => word.text === 'TABLEHEADER');
          const valueHeader = words.filter(word => word.text === 'VALUEHEADER');
          assert.equal(header.length, 1, 'Header must repeat once per table page');
          assert.equal(valueHeader.length, 1);
          const firstRow = Math.min(...words.filter(word => /^ROW\d{3}$/.test(word.text)).map(word => word.yMin));
          assert.ok(header[0]!.yMax <= firstRow + .5, 'Repeated header overlaps the first row');
        }
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test('pinned Vivliostyle CLI renders a real PDF artifact', async () => {
    const artifact = await renderVivliostylePdf(
      '<!doctype html><html><head><meta charset="utf-8"><style>@page{size:A5;margin:15mm}h1{break-after:avoid}</style></head><body><h1>OMI PDF smoke test</h1><p>Vivliostyle paged-media artifact.</p></body></html>',
    );

    assert.equal(artifact.renderer, 'vivliostyle-cli');
    assert.equal(artifact.rendererVersion, '11.0.4');
    assert.equal(new TextDecoder().decode(artifact.bytes.subarray(0, 5)), '%PDF-');
    assert.ok(artifact.bytes.byteLength > 500);
  });
}

if (process.env.OMI_RUN_VIVLIOSTYLE_SMOKE === '1') {
  test('article PDF slices preserve named footnote links and rebase only their own targets', async t => {
    const { execFileSync, spawnSync } = await import('node:child_process');
    if (spawnSync('qpdf', ['--version']).status !== 0) return t.skip('qpdf unavailable');
    const { createHash } = await import('node:crypto');
    const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
    const { join } = await import('node:path');
    const { tmpdir } = await import('node:os');
    const { executeIssuePdfSlice, executeIssuePdfSliceRange, executeIssuePdfSliceBatch, encodeIssuePdfSlice } =
      await import('../server/dist/services/issuePdfSlice.js');
    const dir = await mkdtemp(join(tmpdir(), 'omi-note-links-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    // Each heading is a real destination, but only the other article links to it.
    const articles = [1, 2].map(n => `<section><h1 id="heading-${n}">Study ${n}</h1>
      <p><a href="https://doi.org/10.1234/fig${n}">DOI</a> Text<sup><a role="doc-noteref" href="#note-${n}">${n}</a></sup></p>
      <p><a href="#heading-${3 - n}">Other study</a></p>
      <p style="break-before:page">Notes</p><p role="doc-footnote" id="note-${n}">${n} Note text.</p></section>`).join('');
    const pdf = await renderVivliostylePdf(`<!doctype html><html><head><style>@page{size:A5;margin:15mm}
      section + section{break-before:page}</style></head><body>${articles}</body></html>`);
    const source = Buffer.from(pdf.bytes);
    async function inspect(bytes: Buffer, studies: number[]) {
      const path = join(dir, 'check.pdf');
      await writeFile(path, bytes);
      const { pages, qpdf } = JSON.parse(execFileSync('qpdf', [
        '--json=2', '--json-key=pages', '--json-key=qpdf', '--json-stream-data=none', path,
      ], { encoding: 'utf8' }));
      const object = (ref: string) => qpdf[1]['obj:' + ref].value;
      const dests = object(qpdf[1].trailer.value['/Root'])['/Dests'];
      assert.ok(dests, 'missing destination dictionary');
      const targets = typeof dests === 'string' ? object(dests) : dests;
      assert.equal(pages.length, 2 * studies.length);
      return studies.map((n, index) => {
        const links = object(pages[2 * index].object)['/Annots'].map(object);
        const note = links.find((link: Record<string, string>) => link['/Dest']?.endsWith('note-' + n));
        assert.equal(note?.['/Subtype'], '/Link');
        const name = note['/Dest'];
        const target = targets[name];
        assert.equal(target[0], pages[2 * index + 1].object);
        assert.equal(target[1], '/XYZ');
        assert.ok(links.some((link: Record<string, Record<string, string>>) =>
          link['/A']?.['/URI'] === 'u:https://doi.org/10.1234/fig' + n));
        if (studies.length === 1) assert.deepEqual(Object.keys(targets), [name]);
        else assert.ok(Object.keys(targets).some(key => key.endsWith('heading-' + n)));
        return { name, coordinates: target.slice(2) };
      });
    }
    const expected = await inspect(source, [1, 2]);
    const first = await executeIssuePdfSlice(encodeIssuePdfSlice(source, 1, 2));
    const second = await executeIssuePdfSliceRange(source, 3, 4);
    assert.deepEqual(await inspect(first, [1]), [expected[0]]);
    assert.deepEqual(await inspect(second, [2]), [expected[1]]);
    const query = new URLSearchParams({
      ranges: '1-2,3-4', pageCount: '4', sha256: createHash('sha256').update(source).digest('hex'),
    });
    const batch = await executeIssuePdfSliceBatch(source, query, () => true);
    let offset = 48 + 2 * 44;
    for (const index of [0, 1]) {
      const length = batch.readUInt32BE(48 + index * 44 + 8);
      assert.deepEqual(await inspect(batch.subarray(offset, offset + length), [index + 1]), [expected[index]]);
      offset += length;
    }
  });

  test('issue PDF resolves short article titles and opening-only DOI and open access footers', async t => {
    const { createJournalIssueFromOjsHandoff } = await import('../src/integrations/ojs/importOjsIssue.ts');
    const { createOjsIssueHandoffFixture } = await import('./fixtures/ojsIssueHandoff.ts');
    const { withRunningTitle } = await import('../src/model/publicationRunningShortcodes.ts');
    const { withPrintRunningHeader, clonePublicationStyleTemplate, clonePublicationPublisherTemplate } = await import('../src/services/publicationStyleExport.ts');
    const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
    const { join } = await import('node:path');
    const { tmpdir } = await import('node:os');
    const { execFileSync } = await import('node:child_process');
    const { applyPdfInteractionMode } = await import('../src/services/exportPdf.ts');
    const { projectIssueStudyForExport } = await import('../src/model/issueStudyExport.ts');
    const { renderHtmlArticle } = await import('../src/services/exportHtml.ts');
    function annotationLinks(pdfPath: string) {
      const table = execFileSync('pdfinfo', ['-url', pdfPath], { encoding: 'utf8' });
      return Array.from(table.matchAll(/^\s*(\d+)[ \t]+Annotation[ \t]+(\S+)/gm),
        ([, page, url]) => ({ page: Number(page), url }));
    }
    const input = createOjsIssueHandoffFixture();
    input.issue.doi = '10.1234/issue';
    for (const [index, section] of input.sections.entries()) {
      const article = section.articles[0]!;
      article.submission = { ...article.submission, publicationExternalId: article.publicationExternalId, citationMetadata: { doi: '10.1234/fig' + index } };
    }
    const original = createJournalIssueFromOjsHandoff(input, 'hu');
    const roots = original.sections.filter(section => section.studyMetadata);
    assert.equal(roots.length, 2);
    const issue = { ...original, ...withRunningTitle(withRunningTitle(original, roots[0]!.id, 'ShortAlpha'), roots[1]!.id, 'ShortBeta') };
    const style = clonePublicationStyleTemplate();
    style.firstPage.showRunningHeader = false;
    style.runningHeaders.even = { left: '[omi:page-number]', right: '[omi:journal] [omi:roman-volume]/[omi:number] ([omi:year])' };
    style.runningHeaders.odd = { left: '[omi:short-article-title]', right: '[omi:page-number]' };
    style.runningHeaders.footer = { enabled: true, showFirstPage: true, even: { left: '', center: 'Continued', right: '' }, odd: { left: '', center: 'Continued', right: '' } };
    style.articleOpeningFooter = { enabled: true, fontSize: 7, fields: { left: 'DOI: [omi:article-doi]\nCopyright © [omi:year] [omi:article-authors]\nOpen access notice', right: '' } };
    const body = roots.map((root, index) => `<section class="manuscript-section" data-omi-section-id="${root.id}"><p>Start${index}</p><p style="break-before:page">Next${index}</p><p style="break-before:page">Odd${index}</p><p style="break-before:page">End${index}</p></section>`).join('');
    const html = withPrintRunningHeader(`<!doctype html><html><head><title>Articles</title></head><body><article class="omi-scholarly-article">${body}</article></body></html>`, issue, style, clonePublicationPublisherTemplate());
    const dir = await mkdtemp(join(tmpdir(), 'omi-running-'));
    try {
      const pdf = await renderVivliostylePdf(applyPdfInteractionMode(html, 'print'));
      const path = join(dir, 'issue.pdf'); await writeFile(path, pdf.bytes);
      const pages = execFileSync('pdftotext', ['-layout', path, '-'], { encoding: 'utf8' }).trim().split('\f').filter(page => page.trim());
      assert.equal(pages.length, 8, pages.join('\n'));
      assert.deepEqual(annotationLinks(path), [
        { page: 1, url: 'https://doi.org/10.1234/fig0' },
        { page: 5, url: 'https://doi.org/10.1234/fig1' },
      ]);
      for (const index of [0, 1]) {
        const opening = pages[index * 4]!, continuation = pages[index * 4 + 1]!, odd = pages[index * 4 + 2]!;
        assert.ok(opening.includes('Start' + index) && !opening.includes(index ? 'ShortBeta' : 'ShortAlpha'), opening);
        assert.ok(odd.includes('Odd' + index) && odd.includes(index ? 'ShortBeta' : 'ShortAlpha'), odd);
        assert.match(opening, new RegExp('DOI:\\s*10\\.1234/fig' + index + '\\s*\n[^\n]*Copyright[^\n]*\n[^\n]*Open access notice'));
        assert.ok(!opening.includes('Continued') && !opening.includes('10.1234/fig' + (1 - index)), opening);
        assert.ok(continuation.includes('Next' + index) && continuation.includes('Continued'), continuation);
        assert.match(continuation, new RegExp('^\\s*' + (index * 4 + 2) + '\\s+Folyóirat XXVI/4 \\(2026\\)'));
        assert.doesNotMatch([continuation, odd, pages[index * 4 + 3]].join(' '), /10\.1234|Open access notice/);
      }
      const { spawnSync } = await import('node:child_process');
      await t.test('the OJS page-range export retains only the selected article DOI', { skip: spawnSync('qpdf', ['--version']).status !== 0 }, async () => {
        const { executeIssuePdfSlice, executeIssuePdfSliceRange, executeIssuePdfSliceBatch, encodeIssuePdfSlice } = await import('../server/dist/services/issuePdfSlice.js');
        const slice = await executeIssuePdfSlice(encodeIssuePdfSlice(pdf.bytes, 5, 8));
        const slicedPath = join(dir, 'sliced.pdf'); await writeFile(slicedPath, slice);
        assert.deepEqual(annotationLinks(slicedPath), [{ page: 1, url: 'https://doi.org/10.1234/fig1' }]);
        const direct = await executeIssuePdfSliceRange(Buffer.from(pdf.bytes), 5, 8);
        const directPath = join(dir, 'direct-sliced.pdf'); await writeFile(directPath, direct);
        assert.deepEqual(annotationLinks(directPath), annotationLinks(slicedPath));
        const { createHash } = await import('node:crypto');
        const source = Buffer.from(pdf.bytes);
        const parentSha256 = createHash('sha256').update(source).digest('hex');
        const query = new URLSearchParams({ranges:'1-4,5-8',pageCount:'8',sha256:parentSha256});
        const batch = await executeIssuePdfSliceBatch(source, query, () => true);
        assert.equal(batch.subarray(0,8).toString('ascii'),'OMISLICE');
        assert.equal(batch.readUInt32BE(8),2);
        assert.equal(batch.readUInt32BE(12),8);
        assert.equal(batch.subarray(16,48).toString('hex'),parentSha256);
        let offset = 48 + 2 * 44;
        for (let index=0;index<2;index++) {
          const entry = 48 + index * 44, length = batch.readUInt32BE(entry + 8);
          const bytes = batch.subarray(offset,offset+length);
          assert.equal(batch.readUInt32BE(entry),index*4+1);
          assert.equal(batch.readUInt32BE(entry+4),index*4+4);
          assert.equal(createHash('sha256').update(bytes).digest('hex'),batch.subarray(entry+12,entry+44).toString('hex'));
          const artifactPath = join(dir,'batch-'+index+'.pdf');
          await writeFile(artifactPath,bytes);
          assert.deepEqual(annotationLinks(artifactPath),[{page:1,url:'https://doi.org/10.1234/fig'+index}]);
          offset += length;
        }
        assert.equal(offset,batch.length);
        await assert.rejects(executeIssuePdfSliceBatch(source,query,()=>false),/output memory unavailable/);
        const wrongCount = new URLSearchParams(query);
        wrongCount.set('pageCount','9');
        await assert.rejects(executeIssuePdfSliceBatch(source,wrongCount,()=>true),/source page count mismatch/);
      });
      await t.test('recurring DOI links switch at article boundaries and clear for missing metadata', async () => {
        const second = input.sections[1]!.articles[0]!;
        second.submission = { ...second.submission, citationMetadata: {} };
        const revised = createJournalIssueFromOjsHandoff(input, 'hu');
        const articles = revised.sections.filter(section => section.studyMetadata);
        const headers = clonePublicationStyleTemplate();
        headers.firstPage.showRunningHeader = true;
        headers.runningHeaders.enabled = true;
        headers.runningHeaders.odd = headers.runningHeaders.even = { left: '[omi:article-doi]', right: '[omi:issue-doi]' };
        const sections = articles.map(s => `<section class="manuscript-section" data-omi-section-id="${s.id}" style="break-before:page"><p>Body</p></section>`).join('');
        const html = withPrintRunningHeader(`<!doctype html><html><head><title>DOIs</title></head><body><article class="omi-scholarly-article">${sections}</article></body></html>`, revised, headers);
        const repeated = await renderVivliostylePdf(html);
        const path = join(dir, 'recurring.pdf'); await writeFile(path, repeated.bytes);
        const links = annotationLinks(path);
        assert.deepEqual(links.filter(link => link.page === 1).map(link => link.url).sort(), [
          'https://doi.org/10.1234/fig0', 'https://doi.org/10.1234/issue',
        ]);
        assert.deepEqual(links.filter(link => link.page === 2).map(link => link.url), ['https://doi.org/10.1234/issue']);
      });
      const projected = projectIssueStudyForExport(issue, roots[1]!.id);
      const articleWeb = renderHtmlArticle(projected).html;
      assert.match(articleWeb, /<a href="https:\/\/doi\.org\/10\.1234\/fig1"[^>]*>10\.1234\/fig1<\/a>/);
      const singleHtml = withPrintRunningHeader(renderHtmlArticle(projected, undefined, { noteLayout: 'paged' }).html, projected, style);
      const single = await renderVivliostylePdf(applyPdfInteractionMode(singleHtml, 'interactive'));
      const singlePath = join(dir, 'article.pdf'); await writeFile(singlePath, single.bytes);
      const singleUrls = execFileSync('pdfinfo', ['-url', singlePath], { encoding: 'utf8' });
      assert.match(singleUrls, /1\s+Annotation\s+https:\/\/doi\.org\/10\.1234\/fig1/);
      assert.doesNotMatch(singleUrls, /fig0|10\.1234\/issue/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
}
