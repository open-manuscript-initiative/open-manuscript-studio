import { reorderTableAxis } from '../src/model/tableLayout.ts';
import { changeCellChoice, currentCellFeatures } from '../src/model/wordCellContent.ts';
import { publicPublicationManuscript } from '../src/model/publicationAnnotations.ts';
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
  makeDocx: (body: string, extras?: { relationships?: string; footnotes?: string; entries?: Array<{ name: string; bytes: Uint8Array }> }) => File,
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
    test(mode + ': a later rich cell paragraph and a body marker keep distinct destinations', async () => {
      const styled = '<w:r><w:rPr><w:b/></w:rPr><w:t>Record</w:t></w:r>' + marker('Record') + text(' here');
      const body = '<w:p/><w:tbl><w:tr>' + cell(duplicate)
        + '<w:tc>' + paragraph(duplicate) + paragraph(styled) + '</w:tc></w:tr></w:tbl>'
        + paragraph(duplicate) + paragraph(marked);
      const { document, reopened } = await roundtrip(body, mib);
      assert.deepEqual(fieldPositions(document), [{ container: 'w:tc', count: 6 }, { container: 'w:body', count: 6 }]);
      assert.notEqual(reopened.indexEntries?.[0]?.targetBlockId, reopened.indexEntries?.[1]?.targetBlockId);
      const p = document.getElementsByTagName('w:tc').item(1)!.getElementsByTagName('w:p').item(1)!;
      assert.equal(p.getElementsByTagName('w:b').length, 1);
      assert.match(p.textContent ?? '', /XE\s+"Record"/);
    });

    test(mode + ': a nested table after a spanned column owns its own XE', async () => {
      const body = '<w:tbl><w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr>' + paragraph(duplicate)
        + '</w:tc><w:tc>' + paragraph(duplicate) + table(marked) + '<w:p/></w:tc></w:tr></w:tbl>';
      const { document } = await roundtrip(body, mib);
      const tables = document.getElementsByTagName('w:tbl');
      assert.equal(tables.length, 2);
      assert.deepEqual(fieldPositions(document), [{ container: 'w:tc', count: 6 }]);
      assert.match(tables.item(1)!.textContent ?? '', /XE\s+"Record"/);
    });

    test(mode + ': body bookmarks retain distinct boundaries across a caption and heading', async () => {
      const starts = ['_Toc100', '_Toc101'].map((name, i) => '<w:bookmarkStart w:id="' + i + '" w:name="' + name + '"/>').join('');
      const ends = '<w:bookmarkEnd w:id="0"/><w:bookmarkEnd w:id="1"/>';
      const { reopened, document, warnings } = await roundtrip(
        paragraph(text('Before')) + starts + paragraph(text('Caption'))
        + paragraph('<w:pPr><w:pStyle w:val="Heading1"/></w:pPr>' + text('Chapter') + ends)
        + paragraph('<w:hyperlink w:anchor="_Toc101">' + text('Visit') + '</w:hyperlink>'), mib);
      assert.equal(reopened.namedAnchors?.length, 2);
      assert.equal(reopened.crossReferences?.[0]?.targetId, reopened.namedAnchors?.[1]?.id);
      assert.ok(!warnings.includes('word-bookmark-range-approximated'));
      const emitted = Array.from(document.getElementsByTagName('w:bookmarkStart'));
      assert.deepEqual(emitted.map(el => el.getAttribute('w:name')), ['_Toc100', '_Toc101']);
      assert.equal(document.getElementsByTagName('w:hyperlink').item(0)?.getAttribute('w:anchor'), '_Toc101');
      for (const start of emitted) {
        const end = Array.from(document.getElementsByTagName('w:bookmarkEnd')).find(el => el.getAttribute('w:id') === start.getAttribute('w:id'));
        assert.match(start.parentNode?.textContent ?? '', /Caption/);
        assert.match(end?.parentNode?.textContent ?? '', /Chapter/);
      }
    });

    test(mode + ': body siblings around a paragraph keep a native REF target', async () => {
      const { document, reopened } = await roundtrip('<w:bookmarkStart w:id="3" w:name="Block"/>'
        + paragraph(text('Block text')) + '<w:bookmarkEnd w:id="3"/>'
        + paragraph('<w:fldSimple w:instr=" REF Block ">' + text('Block text') + '</w:fldSimple>'), mib);
      assert.equal(reopened.crossReferences?.length, 1);
      assert.equal(document.getElementsByTagName('w:bookmarkEnd').length, 1);
    });

    test(mode + ': retained note bookmarks share runs with XE and survive a second DOCX import', async () => {
      const note = (kind: string, name: string) => '<w:' + kind + 's xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        + '<w:' + kind + ' w:id="1">' + paragraph('<w:r><w:' + kind + 'Ref/></w:r>' + text('First'))
        + paragraph(text('A ') + '<w:bookmarkStart w:id="0" w:name="' + name + '"/>'
          + text('Bo') + marker('Book') + text('ok') + '<w:bookmarkEnd w:id="0"/>' + text('!'))
        + '</w:' + kind + '></w:' + kind + 's>';
      const file = makeDocx(paragraph('<w:bookmarkStart w:id="0" w:name="Body"/>' + text('Main')
        + '<w:bookmarkEnd w:id="0"/><w:r><w:footnoteReference w:id="1"/><w:endnoteReference w:id="1"/></w:r>'), {
        footnotes: note('footnote', '_Hlk123'),
        entries: [{ name: 'word/endnotes.xml', bytes: new TextEncoder().encode(note('endnote', 'NoteB')) }],
      });
      if (mib) Object.defineProperty(file, 'size', { value: mib * 1024 * 1024 });
      let input = file;
      for (let pass = 0; pass < 2; pass++) {
        const plan = await parseDocxForStudio(input);
        const ms = buildDocxImportManuscript(plan, { source: 'fixture.docx', importMode: 'editorial', importDetectedAuthors: false },
          createBlankManuscript({ kind: 'study', locale: 'en', title: 'Notes' }));
        const reopened = parseOmiJson(serializeOmiJson(ms));
        const output = buildDocxExport(reopened);
        const parts = readZipParts(output.bytes);
        const ids = new Set<string>();
        for (const [part, name] of [['footnotes', '_Hlk123'], ['endnotes', 'NoteB']] as const) {
          const xml = parts.get('word/' + part + '.xml')!.toString('utf8');
          const start = /<w:bookmarkStart w:id="(\d+)" w:name="(\w+)"\/>/.exec(xml);
          assert.equal(start?.[2], name);
          ids.add(start![1]!);
          const range = xml.split(start![0])[1]!.split('<w:bookmarkEnd w:id="' + start![1] + '"/>');
          assert.equal(range.length, 2);
          assert.match(range[0]!, />Bo<.*?XE .*?>ok</s);
          assert.doesNotMatch(range[0]!, />A |>!</);
        }
        assert.equal(ids.size, 2);
        input = new File([new Uint8Array(output.bytes)], 'reopen.docx');
      }
    });
    test(mode + ': two hyperlink elements sharing a URL stay distinct, runs within one link merge', async () => {
      const link = (runs: string) => '<w:hyperlink r:id="same">' + runs + '</w:hyperlink>';
      const file = makeDocx(paragraph(link(text('On') + text('e')) + link(text('Two'))), {
        relationships: '<Relationship Id="same" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.org/" TargetMode="External"/>',
      });
      if (mib) Object.defineProperty(file, 'size', { value: mib * 1024 * 1024 });
      const plan = await parseDocxForStudio(file);
      const ms = buildDocxImportManuscript(plan, { source: 'fixture.docx', importMode: 'editorial', importDetectedAuthors: false },
        createBlankManuscript({ kind: 'study', locale: 'en', title: 'Links' }));
      const output = buildDocxExport(parseOmiJson(serializeOmiJson(ms)));
      const xml = readZipParts(output.bytes).get('word/document.xml')!.toString('utf8');
      const doc = new XmlDomParser().parseFromString(xml, 'application/xml');
      assert.deepEqual(Array.from(doc.getElementsByTagName('w:hyperlink'), item => item.textContent), ['One', 'Two']);
    });

    test(mode + ': partial heading, end-of-paragraph start and start-of-heading end remain distinct', async () => {
      const start = (id: number) => '<w:bookmarkStart w:id="' + id + '" w:name="_Toc' + id + '"/>';
      const end = (id: number) => '<w:bookmarkEnd w:id="' + id + '"/>';
      const heading = '<w:pPr><w:pStyle w:val="Heading1"/></w:pPr>';
      const { reopened, document } = await roundtrip(paragraph(text('Before') + start(1) + start(2))
        + paragraph(text('Only')) + paragraph(heading + end(1) + start(3) + text('Chapter')
          + marker('Chapter') + end(2) + end(3) + text(' suffix')), mib);
      assert.equal(reopened.namedAnchors?.length, 3);
      const values = new Map<string, string>();
      const active = new Map<string, string>();
      for (const element of Array.from(document.getElementsByTagName('*'))) {
        const id = element.getAttribute('w:id') ?? '';
        if (element.tagName === 'w:bookmarkStart') active.set(id, element.getAttribute('w:name')!);
        if (element.tagName === 'w:bookmarkEnd') active.delete(id);
        if (element.tagName === 'w:t') for (const name of active.values()) {
          values.set(name, (values.get(name) ?? '') + element.textContent);
        }
      }
      assert.equal(active.size, 0);
      assert.equal(values.get('_Toc1'), 'Only');
      // The intervening heading is auto-numbered by this synthetic manuscript.
      assert.equal(values.get('_Toc2'), 'Only2. Chapter');
      assert.equal(values.get('_Toc3'), 'Chapter');
      const chapter = reopened.sections.find(section => section.title.includes('Chapter'))!;
      chapter.title = 'Replacement';
      const changed = buildDocxExport(reopened);
      assert.ok(changed.warnings.some(warning => warning.includes('bookmark endpoint')));
      const xml = readZipParts(changed.bytes).get('word/document.xml')!.toString('utf8');
      assert.doesNotMatch(xml, /w:name="_Toc[23]"/);
      assert.equal(xml.match(/w:bookmarkStart/g)?.length, xml.match(/w:bookmarkEnd/g)?.length);
    });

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

  const simple = (code: string, value: string) => '<w:fldSimple w:instr="' + code + '">' + text(value) + '</w:fldSimple>';
  const bytes = (value: string) => new TextEncoder().encode(value);
  const localRel = (id: string, kind: string, target: string) => '<Relationship Id="' + id
    + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/' + kind + '" Target="' + target + '"/>';
  const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const c = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
  const reopenedCell = async (file: File, mib: number) => {
    if (mib) Object.defineProperty(file, 'size', { value: mib * 1024 * 1024 });
    const plan = await parseDocxForStudio(file);
    const manuscript = buildDocxImportManuscript(plan, { source: 'fixture.docx', importMode: 'editorial', importDetectedAuthors: false },
      createBlankManuscript({ kind: 'study', locale: 'en', title: 'Cell features' }));
    const reopened = parseOmiJson(serializeOmiJson(parseOmiJson(serializeOmiJson(manuscript))));
    const visual = reopened.sections.flatMap(section => section.blocks).find(block => block.visual?.kind === 'table')?.visual;
    assert.ok(visual?.kind === 'table');
    const output = buildDocxExport(reopened);
    const parts = readZipParts(output.bytes);
    const doc = parts.get('word/document.xml')!.toString();
    const parsed = new XmlDomParser({ onError: () => { throw new Error('Malformed Word output'); } }).parseFromString(doc, 'application/xml');
    assert.equal(parsed.getElementsByTagName('w:tbl').length, 1);
    return { visual, reopened, parts, doc, output, plan, cellXml: parsed.getElementsByTagName('w:tc').item(2)!.toString() };
  };

  for (const [mode, mib] of [['regular', 0], ['large', 1], ['monograph', 4]] as const) {
    test(mode + ': editable cell controls, links, reference fields, generated fields, citations and native math', async () => {
      const field = '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> SE</w:instrText></w:r>'
        + '<w:r><w:instrText>Q Fig \\* ARABIC </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>'
        + text('7') + '<w:r><w:fldChar w:fldCharType="end"/></w:r>';
      const content = '<w:bookmarkStart w:id="4" w:name="CellTarget"/>' + text('A') + '<w:bookmarkEnd w:id="4"/>'
        + '<w:hyperlink w:anchor="CellTarget">' + text('go') + '</w:hyperlink>'
        + simple('REF CellTarget \\h', 'A') + simple('PAGEREF CellTarget', '3') + simple('NOTEREF CellTarget', '2')
        + field + marker('Record') + simple('CITATION Ref1 \\l 1033', '(2025)')
        + simple('TOC \\o &quot;1-3&quot; \\h', 'Contents') + simple('TOC \\c &quot;Fig&quot;', 'Figures') + simple('INDEX \\c &quot;2&quot;', 'Index')
        + '<w:sdt><w:sdtPr><w:alias w:val="List"/><w:dropDownList><w:listItem w:displayText="First" w:value="1"/>'
        + '<w:listItem w:displayText="Second" w:value="2"/></w:dropDownList></w:sdtPr><w:sdtContent>' + text('First') + '</w:sdtContent></w:sdt>'
        + '<m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:r><m:t>x+y</m:t></m:r></m:oMath>';
      const { cellXml, doc, reopened } = await reopenedCell(makeDocx(table(content) + paragraph(simple('REF CellTarget', 'A'))), mib);
      assert.equal(reopened.namedAnchors?.find(a => a.name === 'CellTarget')?.source?.wordCellPath, '1:0/0');
      for (const name of ['w:bookmarkStart', 'w:hyperlink', 'REF CellTarget', 'PAGEREF CellTarget', 'NOTEREF CellTarget',
        'SEQ Fig', 'CITATION Ref1', 'INDEX ', 'w:dropDownList', 'w:displayText="Second"', 'm:oMath', 'XE ']) {
        assert.ok(cellXml.includes(name), 'Missing ' + name + ' in ' + cellXml);
      }
      assert.equal((doc.match(/ TOC /g) ?? []).length, 2);
      assert.equal((doc.match(/ REF CellTarget/g) ?? []).length, 2);
      assert.equal((doc.match(/x\+y/g) ?? []).length, 1);
    });

    test(mode + ': comments and tracked edits are private and can be restored in an editorial DOCX', async () => {
      const content = '<w:commentRangeStart w:id="4"/>' + text('annotated') + '<w:commentRangeEnd w:id="4"/>'
        + '<w:r><w:commentReference w:id="4"/></w:r><w:del w:id="1"><w:r><w:delText>secret-delete</w:delText></w:r></w:del>'
        + '<w:ins w:id="2">' + text('inserted') + '</w:ins><w:moveFrom w:id="3">' + text('old-move') + '</w:moveFrom>'
        + '<w:moveTo w:id="4">' + text('new-move') + '</w:moveTo><w:r><w:rPr><w:b/>'
        + '<w:rPrChange w:id="5"><w:rPr><w:i/></w:rPr></w:rPrChange></w:rPr><w:t>styled</w:t></w:r>';
      const { reopened, doc, parts } = await reopenedCell(makeDocx(table(content), {
        entries: [{ name: 'word/comments.xml', bytes: bytes('<w:comments xmlns:w="' + word + '"><w:comment w:id="4" w:author="Private Name">'
          + paragraph(text('private-comment')) + '</w:comment></w:comments>') }],
      }), mib);
      assert.doesNotMatch(doc, /secret-delete|old-move|private-comment|Private Name|commentReference|rPrChange/);
      assert.ok(doc.includes('inserted') && doc.includes('new-move') && doc.includes('styled'));
      assert.ok(!parts.has('word/comments.xml'));
      const editorial = readZipParts(buildDocxExport(reopened, { includeCellReview: true }).bytes);
      assert.match(editorial.get('word/comments.xml')!.toString(), /private-comment/);
      const xml = editorial.get('word/document.xml')!.toString();
      for (const token of ['commentRangeStart', 'commentReference', 'secret-delete', 'old-move', '<w:ins ', '<w:moveTo ', '<w:rPrChange '])
        assert.ok(xml.includes(token), 'Missing ' + token);
      assert.doesNotMatch(xml, /Private Name/);
    });

    test(mode + ': local raster, shape, chart and inert embedded packages remain inside the table', async () => {
      const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
      const embedded = (id: string) => '<w:r><w:object xmlns:o="urn:schemas-microsoft-com:office:office">'
        + '<o:OLEObject Type="Embed" ProgID="Excel.Sheet.12" r:id="' + id + '"/></w:object></w:r>';
      const content = '<w:r><w:drawing><wp:inline><wp:docPr id="1" name="Figure"/><a:blip r:embed="pic"/></wp:inline></w:drawing></w:r>'
        + '<w:r><w:drawing><a:prstGeom prst="ellipse"/></w:drawing></w:r>'
        + '<w:r><w:drawing><c:chart xmlns:c="' + c + '" r:id="chart"/></w:drawing></w:r>' + embedded('excel') + embedded('ole');
      const workbook = Uint8Array.of(80, 75, 3, 4, 17, 18), ole = Uint8Array.of(208,207,17,224,161,177,26,225,17);
      const { parts, cellXml, reopened, doc } = await reopenedCell(makeDocx(table(content), {
        relationships: localRel('pic','image','media/sample.png') + localRel('chart','chart','charts/chart.xml')
          + localRel('excel','package','embeddings/one.xlsx') + localRel('ole','oleObject','embeddings/two.bin'),
        entries: [{ name: 'word/media/sample.png', bytes: png }, { name: 'word/embeddings/one.xlsx', bytes: workbook },
          { name: 'word/embeddings/two.bin', bytes: ole }, { name: 'word/charts/chart.xml',
            bytes: bytes('<c:chartSpace xmlns:c="' + c + '"><c:chart><c:plotArea><c:barChart><c:ser><c:tx><c:v>A</c:v></c:tx>'
              + '<c:val><c:numLit><c:pt idx="0"><c:v>42</c:v></c:pt></c:numLit></c:val></c:ser></c:barChart></c:plotArea></c:chart></c:chartSpace>') }],
      }), mib);
      assert.match(cellXml, /a:blip/);
      assert.match(cellXml, /prst="ellipse"/);
      assert.match(cellXml, /c:chart/);
      assert.equal((doc.match(/<a:blip /g) ?? []).length, 1);
      const chartPart = [...parts].find(([name]) => name.startsWith('word/charts/'))![1].toString();
      assert.match(chartPart, /<c:v>42<\/c:v>/);
      assert.match(chartPart, /<c:spPr><a:solidFill><a:srgbClr val="[0-9A-F]{6}"/);
      assert.ok(![...parts.keys()].some(name => name.includes('embeddings/')));
      assert.doesNotMatch(doc, /OLEObject/);
      const copy = readZipParts(buildDocxExport(reopened, { includeCellObjects: true }).bytes);
      assert.equal((copy.get('word/document.xml')!.toString().match(/<o:OLEObject /g) ?? []).length, 2);
      const second = await parseDocxForStudio(new File([new Uint8Array(buildDocxExport(reopened, { includeCellObjects: true }).bytes)], 'again.docx'));
      assert.equal(second.stats.tables, 1);
      assert.equal(second.annotations.filter(a => a.wordCellAttachment).length, 2);
      const tableBlock = second.sections.flatMap(s => s.blocks).find(b => b.visual?.kind === 'table')!.visual;
      assert.ok(tableBlock?.kind === 'table');
      assert.deepEqual(tableBlock.wordCells?.['1:0/0']?.features.map(f => f.kind), ['picture', 'shape', 'chart', 'embedding', 'embedding']);
      for (const [ext, payload] of [['.xlsx', workbook], ['.bin', ole]] as const) {
        assert.deepEqual([...copy].find(([name]) => name.endsWith(ext))?.[1], Buffer.from(payload));
      }
    });
  }

  test('cell dropdown edits retain styles and move the adjacent SEQ without accepting an unknown choice', async () => {
    const control = '<w:sdt><w:sdtPr><w:dropDownList><w:listItem w:displayText="A" w:value="1"/>'
      + '<w:listItem w:displayText="Long" w:value="2"/></w:dropDownList></w:sdtPr><w:sdtContent>'
      + '<w:r><w:rPr><w:b/></w:rPr><w:t>A</w:t></w:r></w:sdtContent></w:sdt>';
    const { visual, reopened } = await reopenedCell(makeDocx(table(control + simple('SEQ Fig', '4'))), 4);
    const p = visual.wordCells!['1:0/0']!;
    const doc = JSON.parse(visual.cellContent!['1:0']!);
    assert.equal(changeCellChoice(p, doc.content[0], 0, 'Unknown'), undefined);
    const updated = changeCellChoice(p, doc.content[0], 0, 'Long')!;
    assert.equal(updated.source.text, 'Long4');
    assert.equal(updated.source.features[1]?.start, 4);
    assert.deepEqual(updated.paragraph.content[0]?.marks, doc.content[0].content[0].marks);
    doc.content[0] = updated.paragraph;
    visual.cellContent!['1:0'] = JSON.stringify(doc);
    visual.cells[1]![0] = updated.source.text;
    visual.wordCells!['1:0/0'] = updated.source;
    const xml = readZipParts(buildDocxExport(reopened).bytes).get('word/document.xml')!.toString();
    assert.match(xml, /<w:sdtContent>.*>Long<\/w:t>.*<\/w:sdt>.*SEQ Fig.*>4<\/w:t>/);
  });

  test('untrusted cell instructions, external objects and changed field results cannot overwrite text or fetch data', async () => {
    const linked = '<w:r><w:object xmlns:o="urn:schemas-microsoft-com:office:office">'
      + '<o:OLEObject Type="Link" ProgID="Package" r:id="outer"/></w:object></w:r>';
    const { visual, reopened, doc, parts } = await reopenedCell(makeDocx(table(simple('SEQ Fig', '1') + linked), {
      relationships: '<Relationship Id="outer" TargetMode="External" Target="https://example.invalid/object.bin" Type="oleObject"/>',
    }), 4);
    assert.doesNotMatch(doc + parts.get('word/_rels/document.xml.rels')!.toString(), /example.invalid|OLEObject/);
    const p = visual.wordCells!['1:0/0']!;
    assert.deepEqual(currentCellFeatures(p, '12 1'), []);
    visual.cells[1]![0] = 'Changed';
    const changed = buildDocxExport(reopened);
    assert.match(readZipParts(changed.bytes).get('word/document.xml')!.toString(), /Changed/);
    assert.doesNotMatch(readZipParts(changed.bytes).get('word/document.xml')!.toString(), /SEQ Fig/);
    assert.ok(changed.warnings.some(w => w.includes('Stale Word cell')));
    p.features.push({ kind: 'field', code: 'INCLUDETEXT "https://example.invalid/"', start: 0, end: 1 });
    assert.throws(() => serializeOmiJson(reopened), /invalid Word cell data/);
    assert.doesNotMatch(readZipParts(buildDocxExport(reopened).bytes).get('word/document.xml')!.toString(), /INCLUDETEXT/);
    assert.ok(!JSON.stringify(publicPublicationManuscript(reopened).sections).includes('wordCells'));
  });

  test('Word form controls survive block-level wrapping, dates, check boxes and combo boxes', async () => {
    const sdt = (props: string, value: string) => '<w:sdt><w:sdtPr>' + props + '</w:sdtPr><w:sdtContent>'
      + value + '</w:sdtContent></w:sdt>';
    const body = '<w:tbl><w:tr>' + cell(text('A')) + cell(text('B')) + '</w:tr><w:tr><w:tc>'
      + sdt('<w:text/>', paragraph(text('Input')))
      + paragraph(sdt('<w:date/>', text('2026-03-04')) + sdt('<w:comboBox><w:listItem w:displayText="Any" w:value="a"/></w:comboBox>', text('Any'))
        + sdt('<w14:checkbox xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"><w14:checked w14:val="1"/></w14:checkbox>', text('☒')))
      + '</w:tc>' + cell(text('B')) + '</w:tr></w:tbl>';
    const { cellXml } = await reopenedCell(makeDocx(body), 4);
    assert.equal((cellXml.match(/<w:sdt>/g) ?? []).length, 4);
    for (const token of ['<w:date', '<w:text', '<w:comboBox', '<w14:checked w14:val="1"', '>Input<']) assert.ok(cellXml.includes(token), token);
  });

  test('a cell CITATION keeps the matching Word bibliography source without private extra data', async () => {
    const source = '<b:Sources xmlns:b="http://schemas.openxmlformats.org/officeDocument/2006/bibliography"><b:Source>'
      + '<b:Tag>Ref1</b:Tag><b:SourceType>Book</b:SourceType><b:Title>Collected papers</b:Title><b:Year>2025</b:Year>'
      + '<b:Comments>private-text</b:Comments></b:Source></b:Sources>';
    const { parts, reopened, output, cellXml } = await reopenedCell(makeDocx(table(simple('CITATION Ref1 \\l 1033', '(2025)')), {
      entries: [{ name: 'customXml/item1.xml', bytes: bytes(source) }],
    }), 4);
    assert.equal(reopened.citations?.length, 1);
    assert.match(cellXml, /CITATION Ref1/);
    const saved = parts.get('customXml/item1.xml')!.toString();
    assert.match(saved, /Collected papers/);
    assert.doesNotMatch(saved, /private-text/);
    const plan = await parseDocxForStudio(new File([new Uint8Array(output.bytes)], 'again.docx'));
    assert.equal(plan.citations.length, 1);
    assert.equal(plan.bibliographicRecords[0]?.title, 'Collected papers');
  });

  test('reordering a column keeps bookmarks and internal HYPERLINK fields in their destination cell', async () => {
    const content = '<w:bookmarkStart w:id="4" w:name="Moved"/>' + text('Here') + '<w:bookmarkEnd w:id="4"/>'
      + simple('HYPERLINK \\l &quot;Moved&quot;', 'link');
    const { visual, reopened } = await reopenedCell(makeDocx(table(content)), 4);
    const moved = reorderTableAxis(visual, 'column', 0, 1);
    assert.ok(moved);
    Object.assign(visual, moved.table);
    const xml = readZipParts(buildDocxExport(reopened).bytes).get('word/document.xml')!.toString();
    const cell = new XmlDomParser().parseFromString(xml, 'application/xml').getElementsByTagName('w:tc').item(3)!;
    assert.equal(cell.getElementsByTagName('w:bookmarkStart').item(0)?.getAttribute('w:name'), 'Moved');
    assert.equal(cell.getElementsByTagName('w:hyperlink').item(0)?.getAttribute('w:anchor'), 'Moved');
  });

  for (const mib of [0, 1, 4]) {
    test('a generated Word list across cell paragraphs closes before the next cell (' + mib + ' MiB)', async () => {
      const first = '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> TOC \\c "Figure" </w:instrText></w:r>'
        + '<w:r><w:fldChar w:fldCharType="separate"/></w:r>' + text('First figure');
      const last = text('Second figure') + '<w:r><w:fldChar w:fldCharType="end"/></w:r>' + text(' after');
      const { cellXml, visual, reopened, doc } = await reopenedCell(makeDocx(table(first + '</w:p><w:p>' + last)), mib);
      assert.match(cellXml, /w:fldCharType="begin".*TOC .*First figure.*<\/w:p><w:p>.*Second figure.*w:fldCharType="end".* after/);
      assert.equal((doc.match(/ TOC /g) ?? []).length, 1);
      const again = await parseDocxForStudio(new File([new Uint8Array(buildDocxExport(reopened).bytes)], 'again.docx'));
      assert.equal(again.stats.tables, 1);
      visual.cells[1]![0] = 'First figure';
      delete visual.cellContent!['1:0'];
      const stale = buildDocxExport(reopened);
      assert.doesNotMatch(readZipParts(stale.bytes).get('word/document.xml')!.toString(), / TOC |Second figure/);
      assert.ok(stale.warnings.some(w => w.includes('changed table cell')));
    });
  }

  test('a monograph retains bookmarks in their original cells without flattening any table', async () => {
    const bookmarked = '<w:bookmarkStart w:id="9" w:name="Inner"/>' + text('Cell text') + '<w:bookmarkEnd w:id="9"/>';
    const { document, warnings } = await roundtrip(table(duplicate) + table(bookmarked) + table(marked), 4);
    const tables = document.getElementsByTagName('w:tbl');
    assert.equal(tables.length, 3);
    const inner = tables.item(1)!.getElementsByTagName('w:tc').item(2)!;
    assert.equal(inner.getElementsByTagName('w:bookmarkStart').item(0)?.getAttribute('w:name'), 'Inner');
    assert.equal(inner.getElementsByTagName('w:bookmarkEnd').length, 1);
    assert.equal(warnings.filter(w => w === 'large-docx-tables-flattened').length, 0);
    assert.deepEqual(fieldPositions(document), [{ container: 'w:tc', count: 6 }]);
  });

  test('unsupported note spans warn and edited note text never inherits a stale range', async () => {
    const file = makeDocx(paragraph('<w:r><w:footnoteReference w:id="1"/></w:r>'), {
      footnotes: '<w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        + '<w:footnote w:id="1">' + paragraph('<w:bookmarkStart w:id="1" w:name="Range"/>'
          + text('First') + '<w:bookmarkEnd w:id="1"/><w:bookmarkStart w:id="2" w:name="Unclosed"/>')
        + paragraph(text('Second')) + '</w:footnote></w:footnotes>',
    });
    const plan = await parseDocxForStudio(file);
    assert.ok(plan.warnings.some(w => w.code === 'word-note-bookmark-unsupported'));
    const ms = buildDocxImportManuscript(plan, { source: 'fixture.docx', importMode: 'editorial', importDetectedAuthors: false },
      createBlankManuscript({ kind: 'study', locale: 'en', title: 'Edited note' }));
    const note = ms.annotations.find(item => item.type === 'note')!;
    assert.equal(note.wordNoteBookmarks?.length, 1);
    note.bodyContent = note.bodyContent!.replace('First', 'Changed');
    const changed = buildDocxExport(ms);
    assert.ok(changed.warnings.some(w => w.includes('note bookmark no longer matches')));
    const xml = readZipParts(changed.bytes).get('word/footnotes.xml')!.toString('utf8');
    assert.match(xml, /Changed/);
    assert.doesNotMatch(xml, /w:bookmark(?:Start|End)/);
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
