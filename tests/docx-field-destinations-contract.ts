import { buildCaptionListEntries } from '../src/model/generatedLists.ts';
import { buildDocxImportManuscript } from '../src/app/docxImportActions.ts';
// Synthetic release checks. Keep Word field destinations across two OMI reopens.
import { createInitialVersioningEnvelope, extractManuscriptState } from '../src/model/versioning.ts';
import { createPersonAgent, createContribution } from '../src/model/identity.ts';
import { collectCrossReferenceTargets } from '../src/model/crossReferences.ts';
import { buildOmiContainer } from '../src/services/omiContainer.ts';
import { inspectOmiContainer } from '../src/services/omiContainerImport.ts';
import { serializeOmiJson } from '../src/services/exportOmi.ts';
import { parseOmiJson } from '../src/services/omiPortableFormat.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createBlankManuscript } from '../src/document/createBlankManuscript.ts';
import { parseDocxForStudio } from '../src/services/docxImportStrategy.ts';
import { buildDocxExport } from '../src/services/exportDocx.ts';
import { DOMParser as XmlDomParser } from '@xmldom/xmldom';

export function registerWordFieldDestinations(
  makeDocx: (body: string) => File,
  readZipParts: (bytes: Uint8Array) => Map<string, Buffer>,
) {
  const text = (value: string) => '<w:r><w:t>' + value + '</w:t></w:r>';
  const marker = (term: string) => '<w:r><w:fldChar w:fldCharType="begin"/></w:r>'
    + '<w:r><w:instrText xml:space="preserve"> XE "' + term + '" </w:instrText></w:r>'
    + '<w:r><w:fldChar w:fldCharType="end"/></w:r>';

  const paragraph = (runs: string) => '<w:p>' + runs + '</w:p>';
  const cell = (runs: string) => '<w:tc>' + paragraph(runs) + '</w:tc>';
  const duplicate = text('Record here');
  const marked = text('Record') + marker('Record') + text(' here');
  const table = (value: string) => '<w:tbl><w:tblGrid><w:gridCol w:w="4000"/><w:gridCol w:w="4000"/></w:tblGrid>'
    + '<w:tr>' + cell(text('Name')) + cell(text('Count')) + '</w:tr>'
    + '<w:tr>' + cell(value) + cell(text('1234')) + '</w:tr></w:tbl>';

  async function roundtrip(body: string, mib: number) {
    // The same fixture goes through each real size-based import path.
    const file = makeDocx(body);
    if (mib) Object.defineProperty(file, 'size', { value: mib * 1024 * 1024 });
    let branch = '';
    const plan = await parseDocxForStudio(file, {
      onProgress: p => { branch = p.monographMode ? 'monograph' : p.largeDocumentMode ? 'large' : 'regular'; },
    });
    assert.equal(branch, mib === 4 ? 'monograph' : mib === 1 ? 'large' : 'regular');
    const ms = { ...createBlankManuscript({ kind: 'study', locale: 'en', title: 'Field test' }),
      sections: plan.sections, annotations: plan.annotations, indexEntries: plan.indexEntries ?? [],
      crossReferences: plan.crossReferences ?? [], namedAnchors: plan.namedAnchors ?? [] };
    // Commit the synthetic imported state before round-tripping it. A native
    // package verifies the current document against the actual revision head.
    const now = new Date().toISOString();
    const author = createPersonAgent({ givenName: 'Test', familyName: 'Author', language: 'en' }, crypto.randomUUID(), now);
    const contribution = createContribution(author.id, ms.id, ['author'], 1, crypto.randomUUID(), now);
    const state = extractManuscriptState({ ...ms, agents: [author], contributions: [contribution] });
    const envelope = createInitialVersioningEnvelope(state, { summary: 'Synthetic import', timestamp: state.updatedAt, completeness: 'complete' });
    const once = parseOmiJson(serializeOmiJson({ ...state, ...envelope }));
    const reopened = parseOmiJson(serializeOmiJson(once));
    const output = buildDocxExport(reopened);
    const document = new XmlDomParser().parseFromString(new TextDecoder().decode(
      readZipParts(output.bytes).get('word/document.xml')), 'application/xml');
    return { document, reopened, warnings: [...plan.warnings.map(x => x.code), ...output.warnings] };
  }

  function fieldPositions(document: ReturnType<XmlDomParser['parseFromString']>) {
    const positions = [];
    for (const p of Array.from(document.getElementsByTagName('w:p'))) {
      let count = 0;
      for (const node of Array.from(p.getElementsByTagName('*'))) {
        if (node.tagName === 'w:t') count += (node.textContent ?? '').length;
        const code = node.tagName === 'w:instrText' ? node.textContent : node.getAttribute('w:instr');
        if (/^\s*XE\s+"Record"/.test(code ?? '')) {
          positions.push({ container: p.parentNode?.nodeName, count });
        }
      }
    }
    return positions;
  }

  for (const [mode, mib] of [['regular', 0], ['large', 1], ['monograph', 4]] as const) {
    if (mib < 4) {
      for (const repeat of [false, true]) {
        test(mode + ': Word XE belongs to its table cell' + (repeat ? ' even with matching body text' : ''), async () => {
          const { document, reopened, warnings } = await roundtrip(table(marked) + (repeat ? paragraph(duplicate) : ''), mib);
          assert.equal(reopened.indexEntries?.length, 1);
          assert.ok(!warnings.some(w => w.includes('XE')));
          assert.equal(document.getElementsByTagName('w:tbl').length, 1);
          assert.deepEqual(fieldPositions(document), [{ container: 'w:tc', count: 6 }]);
          const cells = Array.from(document.getElementsByTagName('w:tc'));
          assert.equal(cells.length, 4);
          assert.match(cells[2]!.textContent ?? '', /XE\s+"Record"/);
        });
      }
    }
    test(mode + ': Word XE in the body stays in the body', async () => {
      const { document } = await roundtrip(paragraph(marked), mib);
      assert.deepEqual(fieldPositions(document), [{ container: 'w:body', count: 6 }]);
    });
    for (const kind of ['REF', 'PAGEREF']) {
      test(mode + ': ' + kind + ' keeps the live bookmark target', async () => {
        const field = '<w:fldSimple w:instr=" ' + kind + ' Target ">' + text(kind === 'REF' ? 'Figure A' : '1') + '</w:fldSimple>';
        const dest = '<w:bookmarkStart w:id="20" w:name="Target"/>' + text('Figure A') + '<w:bookmarkEnd w:id="20"/>';
        const { document, reopened } = await roundtrip(paragraph(text('See ') + field) + paragraph(dest), mib);
        assert.equal(reopened.namedAnchors?.length ?? 0, 1);
        assert.equal(reopened.crossReferences?.[0]?.targetId, reopened.namedAnchors?.[0]?.id);
        assert.equal(document.getElementsByTagName('w:bookmarkStart').item(0)?.getAttribute('w:name'), 'Target');
        const instructions = Array.from(document.getElementsByTagName('w:fldSimple')).map(n => n.getAttribute('w:instr')?.trim());
        assert.ok(instructions.includes(kind + ' Target'));
      });
    }
  }
  for (const kind of ['REF', 'PAGEREF']) {
    test('portable OMI package: ' + kind + ' resolves its live bookmark in the JATS preview', async () => {
      const field = '<w:fldSimple w:instr=" ' + kind + ' Target ">' + text(kind === 'REF' ? 'Figure A' : '1') + '</w:fldSimple>';
      const dest = '<w:bookmarkStart w:id="20" w:name="Target"/>' + text('Figure A') + '<w:bookmarkEnd w:id="20"/>';
      const { reopened } = await roundtrip(paragraph(text('See ') + field) + paragraph(dest), 0);
      const ref = reopened.crossReferences?.[0];
      assert.ok(ref);
      const bookmark = reopened.namedAnchors?.find(item => item.id === ref.targetId);
      assert.ok(bookmark);
      assert.ok(collectCrossReferenceTargets(reopened).some(item => item.id === ref.targetId));
      const result = await buildOmiContainer(reopened);
      const errors = result.diagnostics.filter(d => d.severity === 'error').map(d => d.code);
      assert.deepEqual(errors, [], 'OMI package validation: ' + errors.join(', '));
      assert.ok(result.validForExport);
      const bytes = readZipParts(result.bytes).get('publication/article.jats.xml');
      assert.ok(bytes);
      const article = new XmlDomParser().parseFromString(new TextDecoder().decode(bytes), 'application/xml');
      const links = Array.from(article.getElementsByTagName('xref'));
      assert.equal(links.length, 1);
      assert.equal(links[0]!.getAttribute('ref-type'), 'other');
      const rid = links[0]!.getAttribute('rid');
      assert.ok(rid);
      const destinations = Array.from(article.getElementsByTagName('*')).filter(n => n.getAttribute('id') === rid);
      assert.equal(destinations.length, 1);
      assert.equal(destinations[0]!.textContent, 'Figure A');
      const inspected = await inspectOmiContainer(result.bytes);
      assert.ok(inspected.validForImport, JSON.stringify(inspected.diagnostics));
      assert.equal(inspected.manuscript?.crossReferences?.[0]?.targetId, bookmark.id);
    });
  }

  test('a later rich cell paragraph and a body marker keep distinct destinations', async () => {
    const styled = '<w:r><w:rPr><w:b/></w:rPr><w:t>Record</w:t></w:r>' + marker('Record') + text(' here');
    const body = '<w:p/><w:tbl><w:tr>' + cell(duplicate)
      + '<w:tc>' + paragraph(duplicate) + paragraph(styled) + '</w:tc></w:tr></w:tbl>'
      + paragraph(duplicate) + paragraph(marked);
    const { document, reopened } = await roundtrip(body, 0);
    assert.deepEqual(fieldPositions(document), [{ container: 'w:tc', count: 6 }, { container: 'w:body', count: 6 }]);
    assert.notEqual(reopened.indexEntries?.[0]?.targetBlockId, reopened.indexEntries?.[1]?.targetBlockId);
    const p = document.getElementsByTagName('w:tc').item(1)!.getElementsByTagName('w:p').item(1)!;
    assert.equal(p.getElementsByTagName('w:b').length, 1);
    assert.match(p.textContent ?? '', /XE\s+"Record"/);
  });

  test('a nested table after a spanned column owns its own XE', async () => {
    const body = '<w:tbl><w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr>' + paragraph(duplicate)
      + '</w:tc><w:tc>' + paragraph(duplicate) + table(marked) + '<w:p/></w:tc></w:tr></w:tbl>';
    const { document } = await roundtrip(body, 1);
    const tables = document.getElementsByTagName('w:tbl');
    assert.equal(tables.length, 2);
    assert.deepEqual(fieldPositions(document), [{ container: 'w:tc', count: 6 }]);
    assert.match(tables.item(1)!.textContent ?? '', /XE\s+"Record"/);
  });

  test('monograph resolves split field instructions to bounded ranges, including the hyperlink switch', async () => {
    const split = '<w:r><w:fldChar w:fldCharType="begin"/></w:r>'
      + '<w:r><w:instrText> RE</w:instrText></w:r><w:r><w:instrText>F Target \\h </w:instrText></w:r>'
      + '<w:r><w:fldChar w:fldCharType="separate"/></w:r>' + text('Figure A')
      + '<w:r><w:fldChar w:fldCharType="end"/></w:r>';
    const dest = text('A ') + '<w:bookmarkStart w:id="26" w:name="Target"/>' + text('Figure A')
      + '<w:bookmarkEnd w:id="26"/>' + text(' caption');
    const { document, reopened } = await roundtrip(paragraph(split) + paragraph(dest), 4);
    assert.equal(reopened.crossReferences?.[0]?.wordField?.hyperlink, true);
    assert.equal(document.getElementsByTagName('w:fldSimple').item(0)?.getAttribute('w:instr')?.trim(), 'REF Target \\h');
    const start = document.getElementsByTagName('w:bookmarkStart').item(0)!;
    assert.equal(start.previousSibling?.textContent, 'A ');
    assert.equal(start.nextSibling?.textContent, 'Figure A');
  });

  test('monograph preserves label and warns when the bookmark is missing', async () => {
    const { document, warnings, reopened } = await roundtrip(paragraph(
      '<w:fldSimple w:instr=" PAGEREF Missing ">' + text('Cached page') + '</w:fldSimple>'), 4);
    assert.ok(warnings.includes('word-cross-reference-flattened'));
    assert.equal(reopened.crossReferences?.length, 0);
    assert.match(document.documentElement!.textContent ?? '', /Cached page/);
    assert.equal(document.getElementsByTagName('w:fldSimple').length, 0);
  });

  test('a named section resolves to the actual section id in JATS', async () => {
    const heading = '<w:p><w:pPr><w:outlineLvl w:val="0"/></w:pPr>'
      + '<w:bookmarkStart w:id="7" w:name="Chapter"/>' + text('Chapter one') + '<w:bookmarkEnd w:id="7"/></w:p>';
    const { reopened } = await roundtrip(heading + paragraph('<w:fldSimple w:instr=" REF Chapter ">'
      + text('Chapter one') + '</w:fldSimple>'), 4);
    const packaged = await buildOmiContainer(reopened);
    assert.ok(packaged.validForExport);
    const article = new XmlDomParser().parseFromString(
      readZipParts(packaged.bytes).get('publication/article.jats.xml')!.toString(), 'application/xml');
    const link = article.getElementsByTagName('xref').item(0)!;
    assert.equal(link.getAttribute('ref-type'), 'sec');
    assert.equal(link.getAttribute('rid'), article.getElementsByTagName('sec').item(0)!.getAttribute('id'));
  });

  const target = paragraph('<w:bookmarkStart w:id="7" w:name="Target"/>' + text('Figure A')
    + '<w:bookmarkEnd w:id="7"/>');
  const jump = '<w:hyperlink w:anchor="Target">' + text('Jump here') + '</w:hyperlink>';
  const page = '<w:fldSimple w:instr=" PAGEREF Target ">' + text('42') + '</w:fldSimple>';
  const title = '<w:pPr><w:outlineLvl w:val="0"/></w:pPr>';
  for (const [mode, mib] of [['regular', 0], ['large', 1], ['monograph', 4]] as const) {
    test(mode + ': a standalone internal hyperlink stays bound without any REF field', async () => {
      const { document, reopened } = await roundtrip(paragraph(text('See ') + jump) + target, mib);
      assert.equal(reopened.crossReferences?.[0]?.wordField?.kind, 'HYPERLINK');
      assert.equal(reopened.crossReferences?.[0]?.targetId, reopened.namedAnchors?.[0]?.id);
      assert.equal(document.getElementsByTagName('w:hyperlink').item(0)?.getAttribute('w:anchor'), 'Target');
      assert.equal(document.getElementsByTagName('w:hyperlink').item(0)?.textContent, 'Jump here');
    });

    test(mode + ': a missing internal hyperlink target retains text and reports the loss', async () => {
      const { document, reopened, warnings } = await roundtrip(paragraph(jump), mib);
      assert.equal(reopened.crossReferences?.length, 0);
      assert.ok(warnings.includes('word-cross-reference-flattened'));
      assert.equal(document.getElementsByTagName('w:hyperlink').length, 0);
      assert.match(document.documentElement!.textContent ?? '', /Jump here/);
    });

    test(mode + ': a heading keeps its live page field and emits the title once', async () => {
      const { document, reopened } = await roundtrip(paragraph(title + text('See ') + page) + target, mib);
      const field = document.getElementsByTagName('w:fldSimple');
      assert.equal(field.length, 1);
      assert.equal(field.item(0)?.getAttribute('w:instr')?.trim(), 'PAGEREF Target');
      assert.equal(reopened.sections[0]?.title, 'See 42');
      assert.match(field.item(0)?.parentNode?.textContent ?? '', /See 42$/);
      assert.equal((document.documentElement!.textContent?.match(/See 42/g) ?? []).length, 1);
      const container = await buildOmiContainer(reopened);
      assert.ok(container.validForExport);
      const jats = readZipParts(container.bytes).get('publication/article.jats.xml')!.toString();
      const article = new XmlDomParser().parseFromString(jats, 'application/xml');
      const section = article.getElementsByTagName('sec').item(0)!;
      const html = readZipParts(container.bytes).get('publication/article.html')!.toString();
      assert.equal((html.match(/See /g) ?? []).length, 1);
      const ref = /<span class="section-title"[^>]*>See <a class="xref" href="#([^"]+)">42<\/a><\/span>/.exec(html);
      assert.ok(ref && html.includes('id="' + ref[1] + '"'));
      const heading = section.getElementsByTagName('title').item(0)!;
      assert.equal(heading.getElementsByTagName('xref').item(0)?.textContent, '42');
      assert.equal((section.textContent?.match(/See 42/g) ?? []).length, 1);
    });

    test(mode + ': a page break before a live field does not duplicate the section title', async () => {
      const breakRun = '<w:r><w:br w:type="page"/></w:r>';
      const { document, reopened } = await roundtrip(paragraph(title + text('See') + breakRun + page) + target, mib);
      assert.equal(reopened.sections[0]?.title, 'See 42');
      const paragraphWithField = document.getElementsByTagName('w:fldSimple').item(0)?.parentNode;
      assert.equal(paragraphWithField?.nodeName, 'w:p');
      assert.equal(document.getElementsByTagName('w:br').item(0)?.parentNode?.parentNode, paragraphWithField);
      assert.equal((document.documentElement!.textContent?.match(/See/g) ?? []).length, 1);
      const container = await buildOmiContainer(reopened);
      assert.ok(container.validForExport);
      const parts = readZipParts(container.bytes);
      const jats = parts.get('publication/article.jats.xml')!.toString();
      const article = new XmlDomParser().parseFromString(jats, 'application/xml');
      const section = article.getElementsByTagName('sec').item(0)!;
      const heading = section.getElementsByTagName('title').item(0)!;
      assert.equal(heading.getElementsByTagName('xref').item(0)?.textContent, '42');
      assert.equal((section.textContent?.match(/See/g) ?? []).length, 1);
      const html = parts.get('publication/article.html')!.toString();
      assert.equal((html.match(/>See/g) ?? []).length, 1);
      assert.match(html, /<span class="section-title"[^>]*>See<br><a class="xref"[^>]*>42<\/a><\/span>/);
    });

    test(mode + ': XE after a REF matches the reference label and not the next plain paragraph', async () => {
      const ref = '<w:fldSimple w:instr=" REF Target ">' + text('Figure A') + '</w:fldSimple>';
      for (const repeated of [false, true]) {
        const { document, reopened } = await roundtrip(paragraph(text('See ') + ref + text(' ') + marked)
          + (repeated ? paragraph(text('See Figure A Record here')) : '') + target, mib);
        assert.equal(reopened.indexEntries?.[0]?.targetBlockId, reopened.crossReferences?.[0]?.sourceBlockId);
        assert.deepEqual(fieldPositions(document), [{ container: 'w:body', count: 19 }]);
        const p = document.getElementsByTagName('w:fldSimple').item(0)?.parentNode;
        assert.match(p?.textContent ?? '', /XE\s+"Record"/);
      }
    });

    test(mode + ': separate XE-only paragraphs keep their own positions after blank lines', async () => {
      const { document, reopened } = await roundtrip(paragraph(text('Before')) + '<w:p/>'
        + paragraph(marker('Record')) + paragraph(text('Between'))
        + paragraph('<w:fldSimple w:instr=" XE &quot;Record&quot; "/>') + paragraph(text('After')), mib);
      const targets = reopened.indexEntries?.map(item => item.targetBlockId) ?? [];
      assert.ok(targets.every(Boolean));
      assert.equal(new Set(targets).size, 2);
      assert.deepEqual(fieldPositions(document), Array.from({ length: 2 }, () => ({ container: 'w:body', count: 0 })));
      const paragraphs = Array.from(document.getElementsByTagName('w:p'));
      const between = paragraphs.findIndex(p => p.textContent === 'Between');
      assert.match(paragraphs[between - 1]?.textContent ?? '', /XE\s+"Record"/);
      assert.match(paragraphs[between + 1]?.getElementsByTagName('w:fldSimple').item(0)?.getAttribute('w:instr') ?? '', /XE\s+"Record"/);
    });
  }

  const fieldCode = (code: string) => '<w:r><w:instrText xml:space="preserve">' + code + '</w:instrText></w:r>';
  const complex = (code: string, value: string) => '<w:r><w:fldChar w:fldCharType="begin"/></w:r>'
    + fieldCode(code) + '<w:r><w:fldChar w:fldCharType="separate"/></w:r>' + value
    + '<w:r><w:fldChar w:fldCharType="end"/></w:r>';
  const list = (label: string) => paragraph(complex(' TOC \\h \\z \\c "' + label + '" ', text('Old page 87')));
  const sequence = (label: string) => complex(' SEQ ' + label + ' \\* ARABIC ', text('1'));
  const loadCaptionSample = async (file: File, mib: number) => {
    if (mib) Object.defineProperty(file, 'size', { value: mib * 1024 * 1024 });
    let mode = '';
    const plan = await parseDocxForStudio(file, {
      onProgress: p => { mode = p.monographMode ? 'monograph' : p.largeDocumentMode ? 'large' : 'regular'; },
    });
    assert.equal(mode, mib === 4 ? 'monograph' : mib === 1 ? 'large' : 'regular');
    plan.authors = [{ source: 'core-properties', displayName: 'Test Author', givenName: 'Test', familyName: 'Author' }];
    return buildDocxImportManuscript(plan,
      { importDetectedAuthors: true, source: 'synthetic.docx', importMode: 'editorial' },
      createBlankManuscript({ kind: 'study', locale: 'en', title: 'Field test' }));
  };
  const docXml = (bytes: Uint8Array) => readZipParts(bytes).get('word/document.xml')!.toString();
  for (const [mode, mib] of [['regular', 0], ['large', 1], ['monograph', 4]] as const) {
    test(mode + ': caption lists retain positions and live SEQ fields after OMI and DOCX reopens', async () => {
      const body = paragraph(text('Maps')) + list('Térkép') + paragraph(text('Tables')) + list('Table')
        + paragraph(text('Térkép ') + sequence('Térkép') + text('. North'))
        + paragraph(text('Table ') + sequence('Table') + text('. Counts'));
      const original = await loadCaptionSample(makeDocx(body), mib);
      const portable = parseOmiJson(serializeOmiJson(original));
      const container = await buildOmiContainer(portable);
      const loaded = await inspectOmiContainer(container.bytes);
      assert.ok(container.validForExport && loaded.validForImport && loaded.manuscript);
      let ms = loaded.manuscript;
      for (let cycle = 0; cycle < 2; cycle++) {
        assert.deepEqual(ms.generatedListDefinitions?.map(d => [d.kind, d.source?.captionLabel]),
          [['figures', 'Térkép'], ['tables', 'Table']]);
        assert.ok(ms.generatedListDefinitions?.every(d => d.source?.afterBlockId));
        assert.deepEqual(buildCaptionListEntries(ms.sections, 'figures', 'Térkép').map(e => e.label), ['Térkép 1. North']);
        assert.deepEqual(buildCaptionListEntries(ms.sections, 'tables', 'Table').map(e => e.label), ['Table 1. Counts']);
        const output = buildDocxExport(ms);
        const xml = docXml(output.bytes);
        assert.doesNotMatch(xml, /Old page 87/);
        const doc = new XmlDomParser().parseFromString(xml, 'application/xml');
        const paragraphs = Array.from(doc.getElementsByTagName('w:p'));
        for (const [title, label] of [['Maps', 'Térkép'], ['Tables', 'Table']]) {
          const index = paragraphs.findIndex(p => p.textContent === title);
          assert.ok(index >= 0);
          // Writer drops a field when there is no run between separator and end.
          const result = paragraphs[index + 1]?.getElementsByTagName('w:t');
          assert.equal(result?.length, 1);
          assert.equal(result?.item(0)?.getAttribute('xml:space'), 'preserve');
          assert.equal(result?.item(0)?.textContent, ' ');
          assert.equal(paragraphs[index + 1]?.getElementsByTagName('w:instrText').item(0)?.textContent?.trim(),
            'TOC \\h \\z \\c "' + label + '"');
        }
        const seq = Array.from(doc.getElementsByTagName('w:fldSimple'));
        assert.deepEqual(seq.map(f => f.getAttribute('w:instr')?.trim()), ['SEQ Térkép \\* ARABIC', 'SEQ Table \\* ARABIC']);
        assert.deepEqual(seq.map(f => f.parentNode?.textContent), ['Térkép 1. North', 'Table 1. Counts']);
        assert.ok(seq.every(f => f.getAttribute('w:dirty') === 'true' && f.textContent === '1'));
        if (!cycle) ms = await loadCaptionSample(new File([new Uint8Array(output.bytes)], 'again.docx'), mib);
      }
    });

    test(mode + ': a heading TOC between page breaks survives alongside a caption list', async () => {
      const page = '<w:r><w:br w:type="page"/></w:r>';
      const body = paragraph(text('Preface') + page)
        + paragraph(complex(' TOC \\o "1-3" \\h ', text('Old contents 52'))) + paragraph(page)
        + paragraph(text('Illustrations')) + list('Figure') + paragraph(text('Figure ') + sequence('Figure'));
      let ms = await loadCaptionSample(makeDocx(body), mib);
      for (let cycle = 0; cycle < 2; cycle++) {
        const output = buildDocxExport(ms);
        const xml = docXml(output.bytes);
        assert.doesNotMatch(xml, /Old contents 52|Old page 87/);
        assert.deepEqual(xml.match(/Preface|<w:br w:type="page"\/>| TOC |Illustrations/g),
          ['Preface', '<w:br w:type="page"/>', ' TOC ', '<w:br w:type="page"/>', 'Illustrations', ' TOC ']);
        const doc = new XmlDomParser().parseFromString(xml, 'application/xml');
        const toc = Array.from(doc.getElementsByTagName('w:fldSimple')).find(f => f.getAttribute('w:instr')?.trim().startsWith('TOC '));
        assert.ok(toc);
        assert.equal(toc.getAttribute('w:dirty'), 'true');
        assert.equal(toc.getElementsByTagName('w:t').item(0)?.getAttribute('xml:space'), 'preserve');
        assert.equal(toc.textContent, ' ');
        if (!cycle) ms = await loadCaptionSample(new File([new Uint8Array(output.bytes)], 'toc.docx'), mib);
      }
    });

    test(mode + ': split SEQ codes, styled results, simple lists and adjacent XE markers coexist', async () => {
      const split = sequence('Figure').replace(fieldCode(' SEQ Figure \\* ARABIC '),
        fieldCode(' SE') + fieldCode('Q Figure \\* ARABIC ')).replace(text('1'),
        '<w:r><w:rPr><w:b/></w:rPr><w:t>1</w:t></w:r>');
      const body = paragraph(text('Figures')) + paragraph('<w:fldSimple w:instr=" TOC \\c &quot;Figure&quot; ">'
        + text('Cached 12') + '</w:fldSimple>') + paragraph(text('Figure ') + split + marker('Record')
        + text(' and ') + '<w:fldSimple w:instr=" SEQ Figure \\r 4 ">' + text('4') + '</w:fldSimple>');
      const ms = await loadCaptionSample(makeDocx(body), mib);
      const xml = docXml(buildDocxExport(ms).bytes);
      assert.doesNotMatch(xml, /Cached 12/);
      const doc = new XmlDomParser().parseFromString(xml, 'application/xml');
      const seq = Array.from(doc.getElementsByTagName('w:fldSimple'));
      assert.equal(ms.generatedListDefinitions?.[0]?.source?.captionLabel, 'Figure');
      assert.deepEqual(seq.map(f => f.textContent), ['1','4']);
      assert.equal(seq[1]?.getAttribute('w:instr')?.trim(), 'SEQ Figure \\r 4');
      assert.equal(seq[0]?.getElementsByTagName('w:rStyle').item(0)?.getAttribute('w:val'), 'OMIStrong');
      assert.deepEqual(fieldPositions(doc), [{container: 'w:body', count: 8}]);
      assert.equal(seq[0]?.getElementsByTagName('w:instrText').length, 0);
    });

    test(mode + ': retain SEQ instructions in headings and before Word calculates a first result', async () => {
      const body = paragraph(title + text('Plate ') + sequence('Plate'))
        + paragraph(text('Next ') + '<w:fldSimple w:instr=" SEQ Plate "/>')
        + paragraph('<w:fldSimple w:instr=" SEQ Plate "/>');
      const ms = await loadCaptionSample(makeDocx(body), mib);
      const output = buildDocxExport(ms);
      const doc = new XmlDomParser().parseFromString(docXml(output.bytes), 'application/xml');
      const seq = Array.from(doc.getElementsByTagName('w:fldSimple'));
      assert.deepEqual(seq.map(f => f.getAttribute('w:instr')?.trim()), ['SEQ Plate \\* ARABIC', 'SEQ Plate', 'SEQ Plate']);
      assert.deepEqual(seq.map(f => f.textContent), ['1', '', '']);
      assert.equal((doc.documentElement?.textContent?.match(/Plate 1/g) ?? []).length, 1);
    });

    test(mode + ': never reinsert stale field values or untrusted Word instructions', async () => {
      const ms = await loadCaptionSample(makeDocx(paragraph(text('Figures')) + list('Figure')
        + paragraph(text('Figure ') + sequence('Figure') + text('. Caption'))), mib);
      const block = ms.sections.flatMap(s => s.blocks).find(b => b.wordSequences?.length)!;
      const clean = block.content;
      block.content = clean.replace('Caption', 'Updated');
      assert.match(docXml(buildDocxExport(ms).bytes), /SEQ Figure/);
      assert.deepEqual(buildCaptionListEntries(ms.sections, 'figures', 'Figure').map(e => e.label), ['Figure 1. Updated']);
      block.content = clean.replace('1', '9');
      const edited = buildDocxExport(ms);
      assert.match(docXml(edited.bytes), /9/);
      assert.doesNotMatch(docXml(edited.bytes), /SEQ Figure/);
      assert.ok(edited.warnings.some(w => w.includes('SEQ')));
      block.content = clean;
      block.wordSequences![0]!.instruction = 'SEQ Figure \\* ARABIC "BAD_FIELD"';
      ms.generatedListDefinitions![0]!.source!.captionLabel = 'Bad" BAD_LIST';
      const rejected = buildDocxExport(ms);
      assert.doesNotMatch(docXml(rejected.bytes), /BAD_FIELD|BAD_LIST|SEQ Figure/);
      assert.ok(rejected.warnings.some(w => w.includes('caption list')));
    });
  }
}
