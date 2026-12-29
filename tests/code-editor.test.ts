import { projectLatex, planLatex, appendLatex, latexTransaction, LatexError } from '../src/editor/latexManuscript.ts';
import { resultKeys, sameResults, stepResult } from '../src/model/projectSearchNavigation.ts';
import { makePreset, presetLimit, readPresets, recallPreset } from '../src/model/projectSearchPresets.ts';
import { searchScope, type SearchScope } from '../src/model/projectSearchScope.ts';
import { samplePlot, validPlotCells } from '../src/model/functionPlot.ts';
import { findSources, hitLimit, previewChanges } from '../src/model/projectSearch.ts';
import { assembled, reconcile, type Conflict } from '../src/integrations/github/threeWay.ts';
import { github, GitHubError, parseRepo, sourceFile, type Listing } from '../src/integrations/github/client.ts';
import { pullSources, reviewSources, sourcePairs } from '../src/integrations/github/sources.ts';
import { inspectProject } from '../src/integrations/github/projectPackage.ts';
import { comparisonPreference } from '../src/components/code/comparisonPreference.ts';
import { createBlankManuscript } from '../src/document/createBlankManuscript.ts';
import { publicPublicationManuscript } from '../src/model/publicationAnnotations.ts';
import { compareResults, compareChart } from '../src/model/resultComparison.ts';
import { readResultHistory, recordResult } from '../src/model/resultHistory.ts';
import { approvedResults, restoredResult, checkResults, eligible, previewResults, updatedSections } from '../src/components/code/publicationResults.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { EditorSelection, EditorState as CodeState } from '@codemirror/state';
import { chartResult, readDataOutput, tableResult, chartLabels } from '../src/components/code/visualOutput.ts';
import { syntax } from '../src/components/code/codeLanguages.ts';
import { Schema } from '@tiptap/pm/model';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { history, undo } from '@tiptap/pm/history';
import { type SourceUnit, previewResultStatus, runDigest, matchesRunSources, resultStatus, sourceDigest, codeAtSelection, refreshTargets, codeFileName, codeLanguages, codeLimit, codeTransaction, languageForFile, languages, readCodeFile } from '../src/editor/codeDocument.ts';
import { buildContinuousManuscriptDocument, projectContinuousManuscriptDocument, OMI_VISUAL_NODE } from '../src/editor/continuousManuscriptDocument.ts';
import { renderHtmlArticle } from '../src/services/exportHtml.ts';
import { renderJatsArticle } from '../src/services/exportJats.ts';
import { createTestManuscript } from './testManuscriptFixture.ts';
import { createInitialVersioningEnvelope, extractManuscriptState } from '../src/model/versioning.ts';
import { buildOmiContainer } from '../src/services/omiContainer.ts';
import { inspectOmiContainer } from '../src/services/omiContainerImport.ts';
import { refreshVisualData } from '../src/model/refreshVisualData.ts';
import type { OmiSection, OmiTableBlockData, OmiChartBlockData } from '../src/types/omi.ts';

const attrs = { omiBlockId: { default: null }, omiSectionId: { default: null } };
const schema = new Schema({ nodes: {
  doc: { content: 'block+' },
  paragraph: { group: 'block', content: 'inline*', attrs },
  text: { group: 'inline' },
  note: { group: 'inline', inline: true, atom: true },
  [OMI_VISUAL_NODE]: { group: 'block', atom: true, attrs: {
    ...attrs, omiVisual: { default: null }, omiBlockType: { default: null }, omiAnchorId: { default: null },
  } },
  codeBlock: { group: 'block', content: 'text*', marks: '', code: true, attrs: { ...attrs, language: { default: null }, omiSourceName: { default: null }, omiHideFromPublication: { default: null } } },
} });

function paragraphState(empty = false) {
  const block = schema.node('paragraph', { omiBlockId: 'original', omiSectionId: 's1' },
    empty ? [] : [schema.text('Body'), schema.node('note')]);
  const doc = schema.node('doc', null, [block]);
  return EditorState.create({ doc, selection: TextSelection.create(doc, 1, block.nodeSize - 1), plugins: [history()] });
}

test('source filenames and language detection include scholarly formats', () => {
  for (const language of codeLanguages) {
    for (const extension of languages[language]) assert.equal(languageForFile('a.' + extension.toUpperCase()), language);
    assert.equal(languageForFile(codeFileName('', language)), language);
  }
  assert.equal(languageForFile('study.JATS'), 'xml');
  assert.equal(languageForFile('notes.tei'), 'xml');
  assert.equal(languageForFile('unknown.xyz'), 'text');
  assert.equal(codeFileName('article.tei', 'xml'), 'article.tei');
  assert.equal(codeFileName('path/test', 'latex'), 'path_test.tex');
});

test('UTF-8 file reads preserve line structure and reject invalid, binary and oversized inputs', () => {
  const bytes = (text: string) => new TextEncoder().encode(text).buffer;
  assert.deepEqual(readCodeFile(bytes('\uFEFFő\r\n\tá\r\n')), { text: 'ő\n\tá\n', eol: '\r\n', bom: true });
  assert.deepEqual(readCodeFile(bytes('a\rb')), { text: 'a\nb', eol: '\r', bom: false });
  assert.throws(() => readCodeFile(bytes('abc\0xyz')));
  assert.throws(() => readCodeFile(new Uint8Array([0xff]).buffer));
  assert.throws(() => readCodeFile(new ArrayBuffer(codeLimit + 1)));
});

test('insertion preserves selected text and notes, editing is an independent undo step', () => {
  const original = paragraphState();
  assert.equal(codeTransaction(original, { kind: 'source', text: '', language: 'text' }), null);
  const inserted = original.apply(codeTransaction(original, { kind: 'source', text: 'print(1)', language: 'python' })!);
  assert.ok(inserted.doc.firstChild?.eq(original.doc.firstChild!));
  const updated = inserted.apply(codeTransaction(inserted, { kind: 'source', text: 'print(2)', language: 'r' })!);
  assert.equal(updated.doc.childCount, 2);
  assert.equal(codeAtSelection(updated)?.attrs.language, 'r');
  assert.equal(codeAtSelection(updated)?.textContent, 'print(2)');
  assert.ok(undo(updated, tr => assert.ok(updated.apply(tr).doc.eq(inserted.doc))));
});

test('code replaces an empty paragraph and keeps its identity and whitespace through OMI and publication exports', () => {
  const source = '<script>\n\t  a && b\n</script>\n';
  const empty = paragraphState(true);
  const created = empty.apply(codeTransaction(empty, { kind: 'source', text: 'a', language: 'text' })!);
  const edited = created.apply(codeTransaction(created, { kind: 'source', text: source, language: 'html' })!);
  const sections = projectContinuousManuscriptDocument(edited.doc.toJSON(), []);
  assert.equal(sections.length, 1);
  assert.equal(sections[0]!.id, 's1');
  assert.equal(sections[0]!.blocks[0]!.id, 'original');
  assert.ok(schema.nodeFromJSON(buildContinuousManuscriptDocument(sections)).eq(edited.doc));
  const manuscript = createTestManuscript();
  manuscript.sections = sections;
  const escaped = '&lt;script&gt;\n\t  a &amp;&amp; b\n&lt;/script&gt;\n';
  assert.ok(renderHtmlArticle(manuscript).html.includes('<pre><code class="language-html">' + escaped + '</code></pre>'));
  assert.ok(renderJatsArticle(manuscript).xml.includes('preformat-type="code">' + escaped + '</preformat>'));
  const block = sections[0]!.blocks[0]!;
  block.content = block.content.replace('"html"', '"x onclick=bad"');
  assert.ok(renderHtmlArticle(manuscript).html.includes('<pre><code>' + escaped + '</code></pre>'));
});

test('all selectable grammars can open a document', () => {
  for (const language of codeLanguages) {
    const state = CodeState.create({ doc: 'x = 42', extensions: [syntax(language)] });
    assert.equal(state.doc.toString(), 'x = 42', language);
  }
});

test('a result preserves the existing source and contains only escaped, preformatted output in OMI, HTML and JATS', () => {
  const empty = paragraphState(true);
  const original = empty.apply(codeTransaction(empty, { kind: 'source', text: 'print(42)', language: 'python' })!);
  const output = '<img src="x">\r\n\t  42 & 🐍\n';
  const after = original.apply(codeTransaction(original, { kind: 'output', output })!);
  assert.ok(after.doc.firstChild?.eq(original.doc.firstChild!));
  assert.equal(after.doc.childCount, 2);
  assert.equal(codeAtSelection(after)?.attrs.language, 'output');
  assert.equal(codeAtSelection(after)?.textContent, output.replace('\r\n', '\n'));
  const sections = projectContinuousManuscriptDocument(after.doc.toJSON(), [], { createId: () => 'result' });
  assert.deepEqual(sections[0]!.blocks.map(block => block.id), ['original', 'result']);
  const reopened = schema.nodeFromJSON(buildContinuousManuscriptDocument(sections));
  assert.equal(reopened.lastChild?.attrs.language, 'output');
  assert.equal(reopened.lastChild?.textContent, output.replace('\r\n', '\n'));
  const manuscript = createTestManuscript();
  manuscript.sections = sections;
  const html = renderHtmlArticle(manuscript).html;
  const xml = renderJatsArticle(manuscript).xml;
  assert.ok(html.includes('<pre><code class="language-output">&lt;img'));
  assert.ok(xml.includes('preformat-type="output">&lt;img'));
  for (const rendered of [html, xml]) {
    assert.ok(rendered.includes('\n\t  42 &amp; 🐍\n'));
    assert.ok(!rendered.includes('<img src="x">'));
  }
  assert.ok(undo(after, tr => assert.ok(after.apply(tr).doc.eq(original.doc))));
});

test('one transaction inserts source and result without removing a selection or note, and can update the source in place', () => {
  for (const original of [paragraphState(), paragraphState(true)]) {
    const pair = { kind: 'both', text: 'print(2)', language: 'python', output: '2\n' } as const;
    const after = original.apply(codeTransaction(original, pair)!);
    const count = after.doc.childCount;
    if (original.doc.firstChild!.content.size) {
      assert.equal(count, 3);
      assert.ok(after.doc.firstChild?.eq(original.doc.firstChild!));
    } else {
      assert.equal(count, 2);
      assert.equal(after.doc.firstChild?.attrs.omiBlockId, 'original');
    }
    assert.equal(after.doc.child(count - 2).textContent, 'print(2)');
    assert.equal(after.doc.lastChild?.textContent, '2\n');
    assert.ok(undo(after, tr => assert.ok(after.apply(tr).doc.eq(original.doc))));
    const initial = original.apply(codeTransaction(original, { kind: 'source', text: 'print(1)', language: 'python' })!);
    const changed = initial.apply(codeTransaction(initial, pair)!);
    assert.ok(changed.doc.eq(after.doc));
    assert.ok(undo(changed, tr => assert.ok(changed.apply(tr).doc.eq(initial.doc))));
  }
});

test('empty results are not insertable and illegal XML characters cannot enter publication output', () => {
  const original = paragraphState();
  assert.equal(codeTransaction(original, { kind: 'output', output: ' \n\t' }), null);
  const after = original.apply(codeTransaction(original, { kind: 'output', output: 'ok\0\u001b' })!);
  assert.equal(after.doc.lastChild?.textContent, 'ok\uFFFD\uFFFD');
});

test('structured outputs preserve quoted separators, Unicode and cell values without importing arbitrary attributes', () => {
  const csv = readDataOutput('Név;Érték\r\n"Ő; ""B""";1,5\r\n"Két\nsor";2,5\r\n', 'python')!;
  assert.deepEqual(csv.cells, [['Név', 'Érték'], ['Ő; "B"', '1,5'], ['Két\nsor', '2,5']]);
  assert.equal(csv.header, true);
  assert.equal(chartResult(csv, true, 'line')?.cells[1]?.[1], '1,5');
  const data = readDataOutput(JSON.stringify({
    kind: 'table', headerRows: 0, cells: [['<b>A</b>', false], [null, 0]],
    cellContent: { '0:0': 'ignored' }, omiBlockId: 'untrusted', caption: 'Data',
  }), 'javascript')!;
  const table = tableResult(data, data.header);
  assert.deepEqual(table, { kind: 'table', headerRows: 0, cells: [['<b>A</b>', 'false'], ['', '0']], caption: 'Data' });
  assert.equal(chartResult(data, false, 'bar'), undefined);
  const tsv = readDataOutput('A\t1\nB\t3\n', 'lua')!;
  assert.equal(tsv.header, false);
  assert.deepEqual(chartResult(tsv, false, 'bar')?.cells.slice(1), tsv.cells);
});

test('invalid output remains plain text and invalid numeric series do not become zero', () => {
  for (const value of [
    'plain text', 'a,b\n1,2,3', 'h,v\n"open,2', '[[1],[1,2]]', '[{"x":1},{"y":2}]',
    '[[{"kind":"image"}]]', '{"kind":"image","cells":[["A"]]}', '[[1,2]]\nconsole',
    JSON.stringify(Array.from({ length: 5001 }, () => [1,2])),
  ]) assert.equal(readDataOutput(value, 'python'), undefined, value.slice(0, 40));
  for (const value of ['abc', '', '1a', 'NaN', 'Infinity', '1e500']) {
    const data = { cells: [['A', 'B'], ['a', value], ['b', '2']], header: true };
    assert.equal(chartResult(data, true, 'bar'), undefined);
  }
  const negative = readDataOutput('x,y\na,-1\nb,2', 'python')!;
  assert.equal(chartResult(negative, true, 'pie'), undefined);
  assert.equal(chartResult(negative, true, 'scatter'), undefined);
});

test('all native chart variants keep their source and scatter maps numeric pairs to X and Y', () => {
  const data = readDataOutput('[["x","y"],[1,2],[4,5]]', 'javascript')!;
  for (const type of Object.keys(chartLabels) as Array<keyof typeof chartLabels>) {
    const chart = chartResult(data, true, type)!;
    assert.equal(chart.chartType, type);
    assert.deepEqual(type === 'scatter' ? chart.cells.map(row => row.slice(1)) : chart.cells, data.cells);
  }
});

test('native tables and charts round-trip through OMI and publication exports without replacing existing source', () => {
  const empty = paragraphState(true);
  const source = { kind: 'source', text: 'print(42)', language: 'python' } as const;
  const original = empty.apply(codeTransaction(empty, source)!);
  const data = readDataOutput('Year,Count\n1700,42\n1701,23\n', 'python')!;
  for (const output of [tableResult(data, true), chartResult(data, true, 'line')!]) {
    const state = original.apply(codeTransaction(original, { kind: 'output', output })!);
    assert.ok(state.doc.firstChild!.eq(original.doc.firstChild!));
    const sections = projectContinuousManuscriptDocument(state.doc.toJSON(), []);
    const block = sections[0]!.blocks[1]!;
    assert.notEqual(block.id, 'original');
    assert.equal(block.type, output.kind);
    assert.deepEqual(block.visual, output);
    const reopened = schema.nodeFromJSON(buildContinuousManuscriptDocument(JSON.parse(JSON.stringify(sections))));
    assert.deepEqual(reopened.lastChild?.attrs.omiVisual.cells, output.cells);
    assert.equal(reopened.lastChild?.attrs.omiBlockId, block.id);
    const manuscript = createTestManuscript();
    manuscript.sections = sections;
    assert.ok(renderHtmlArticle(manuscript).html.includes(output.kind === 'chart' ? 'data-chart-type="line"' : '<table'));
    assert.ok(renderJatsArticle(manuscript).xml.includes(output.kind === 'chart' ? 'fig-type="chart"' : '<table-wrap'));
    const pair = empty.apply(codeTransaction(empty, { ...source, kind: 'both', output })!);
    assert.equal(pair.doc.childCount, 2);
    assert.ok(undo(pair, tr => assert.ok(pair.apply(tr).doc.eq(empty.doc))));
    const alone = empty.apply(codeTransaction(empty, { kind: 'output', output })!);
    assert.equal(alone.doc.childCount, 1);
    assert.equal(alone.doc.firstChild?.attrs.omiBlockId, 'original');
  }
});

test('refresh retains table styles by coordinate, updates rich text and prunes removed rows and columns', () => {
  const rich = (text: string) => JSON.stringify({ type: 'doc', content: [
    { type: 'paragraph', attrs: { omiAlign: 'right' }, content: [{ type: 'text', text, marks: [{ type: 'bold' }] }] },
  ] });
  const table: OmiTableBlockData = {
    kind: 'table', headerRows: 1, caption: 'Original', publicationTableStyle: 'Report',
    cells: [['Year', 'N', 'X'], ['1700', '14', 'a'], ['1701', '16', 'b']],
    publicationCellStyles: { '1:1': 'Figures', '1:2': 'Removed' },
    publicationCellOverrides: { '1:1': ['backgroundColor'], '2:0': ['borders'] },
    cellFormats: { '1:1': { backgroundColor: '#123456', borders: { top: { style: 'solid' } } }, '2:1': { textRotation: 90 } },
    cellContent: { '1:1': rich('14'), '2:1': rich('16') }, columnWidths: [45, 30, 25],
    rowHeights: { '1': { mode: 'exact', heightPt: 18 }, '2': { mode: 'minimum', heightPt: 20 } },
    rowSplitDefault: 'allow', rowSplitOverrides: { '1': 'keep', '2': 'allow' }, fontSizeReduction: 0,
  };
  const cells = [['Year', 'Count'], ['1700', '229']];
  const next = refreshVisualData(table, { kind: 'table', headerRows: 0, caption: 'New', cells });
  assert.deepEqual(next, { ...table, cells, columnWidths: [60, 40], rowHeights: { '1': table.rowHeights!['1'] },
    rowSplitOverrides: { '1': 'keep' }, publicationCellStyles: { '1:1': 'Figures' },
    publicationCellOverrides: { '1:1': ['backgroundColor'] }, cellFormats: { '1:1': table.cellFormats!['1:1'] },
    cellContent: { '1:1': rich('229') } });
  assert.equal(table.cellContent!['1:1'], rich('14'));
  assert.ok(next?.kind === 'table');
  const wider = refreshVisualData(next, { kind: 'table', cells: table.cells });
  assert.ok(wider?.kind === 'table');
  assert.deepEqual(wider.columnWidths, [40, 26.666667, 33.333333]);
  assert.deepEqual(wider.cellFormats, next.cellFormats);
});

test('refresh refuses to conceal data in merges or erase notes and mixed text runs', () => {
  const table: OmiTableBlockData = { kind: 'table', headerRows: 0, cells: [['A', ''], ['B', '2']],
    cellMerges: [{ row: 0, column: 0, rowSpan: 1, colSpan: 2 }] };
  const update = (cells: string[][]) => refreshVisualData(table, { kind: 'table', cells });
  assert.equal(update([['A', 'x'], ['B', '3']]), undefined);
  assert.equal(update([['A'], ['B']]), undefined);
  assert.equal(update([['A'], ['B', 'x']]), undefined);
  for (const children of [
    [{ type: 'text', text: 'B' }, { type: 'omiNote', attrs: { noteId: 'n', anchorId: 'a' } }],
    [{ type: 'text', text: 'B', marks: [{ type: 'bold' }] }, { type: 'text', text: 'C' }],
  ]) {
    table.cells[1]![0] = children.map(child => child.text).join('');
    table.cellContent = { '1:0': JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: children }] }) };
    assert.equal(update([['A', ''], ['new', '3']]), undefined);
    assert.equal(update([['A', '']]), undefined);
    const cells = [['Changed', ''], [table.cells[1]![0]!, '3']];
    assert.deepEqual(update(cells), { ...table, cells });
  }
});

test('only the chosen visual is refreshed across code size changes, OMI projection and undo', () => {
  const previous: OmiChartBlockData = { kind: 'chart', chartType: 'line', title: 'Title', caption: 'Caption',
    stylePreset: 'contrast', showGrid: false, showLegend: false, showValues: true, cells: [['Year', 'N'], ['1700', '5']] };
  const chart = (id: string) => schema.node(OMI_VISUAL_NODE, { omiBlockId: id, omiSectionId: 's1',
    omiAnchorId: 'anchor-' + id, omiBlockType: 'chart', omiVisual: previous });
  const code = schema.node('codeBlock', { omiBlockId: 'source', omiSectionId: 's1', language: 'python' }, schema.text('old'));
  const doc = schema.node('doc', null, [chart('before'), code, chart('after')]);
  const state = EditorState.create({ doc, selection: TextSelection.create(doc, 2), plugins: [history()] });
  const cells = [['Year', 'N'], ['1700', '57']];
  const output: OmiChartBlockData = { kind: 'chart', chartType: 'line', cells, title: 'Do not replace' };
  const both = { kind: 'both', output, language: 'python', text: 'longer source' } as const;
  assert.equal(codeTransaction(state, { ...both, refreshId: 'missing' }), null);
  assert.equal(codeTransaction(state, { ...both, refreshId: 'after', output: { ...output, chartType: 'pie' } }), null);
  assert.equal(codeTransaction(state, { ...both, refreshId: 'after', output: { kind: 'table', cells } }), null);
  for (const [index, target] of refreshTargets(state).entries()) {
    const next = state.apply(codeTransaction(state, { ...both, refreshId: target.id })!);
    assert.equal(next.doc.childCount, 3);
    assert.equal(next.doc.child(1).textContent, both.text);
    assert.ok(next.doc.child(2 - index * 2).eq(doc.child(2 - index * 2)));
    const block = next.doc.child(index * 2);
    assert.deepEqual(block.attrs.omiVisual, { ...previous, cells });
    assert.equal(block.attrs.omiAnchorId, 'anchor-' + target.id);
    const projected = projectContinuousManuscriptDocument(next.doc.toJSON(), []);
    assert.deepEqual(projected[0]!.blocks[index * 2]!.visual, { ...previous, cells });
    assert.ok(undo(next, tr => assert.ok(next.apply(tr).doc.eq(doc))));
  }
  const duplicate = EditorState.create({ doc: schema.node('doc', null, [code, chart('same'), chart('same')]) });
  assert.deepEqual(refreshTargets(duplicate), []);
  assert.equal(codeTransaction(duplicate, { ...both, refreshId: 'same' }), null);
});

test('a hidden source and linked chart survive an OMI archive round-trip, a move and a source edit', async () => {
  const original = paragraphState();
  const data = readDataOutput('Year,Count\n1700,42\n', 'python')!;
  const output = chartResult(data, true, 'bar')!;
  const pair = original.apply(codeTransaction(original, { kind: 'both', output, linkSource: true, hideFromPublication: true,
    language: 'python', text: 'print(42)' }, 'First editor')!);
  const sourceId = pair.doc.child(1).attrs.omiBlockId;
  assert.ok(sourceId);
  assert.notEqual(sourceId, 'original');
  assert.equal(pair.doc.lastChild!.attrs.omiVisual.sourceCodeBlockId, sourceId);
  const manuscript = createTestManuscript();
  manuscript.sections = projectContinuousManuscriptDocument(pair.doc.toJSON(), []);
  const state = extractManuscriptState(manuscript);
  const envelope = createInitialVersioningEnvelope(state, { summary: 'Linked example', timestamp: state.updatedAt, completeness: 'complete' });
  const archive = await buildOmiContainer({ ...state, ...envelope });
  assert.equal(archive.validForExport, true, JSON.stringify(archive.diagnostics));
  const loaded = await inspectOmiContainer(archive.bytes);
  assert.equal(loaded.validForImport, true, JSON.stringify(loaded.diagnostics));
  const reopened = schema.nodeFromJSON(buildContinuousManuscriptDocument(loaded.manuscript!.sections));
  assert.equal(reopened.lastChild!.attrs.omiVisual.resultHistory.current.actor, 'First editor');
  assert.equal(reopened.child(1).attrs.omiHideFromPublication, true);
  assert.equal(reopened.child(1).textContent, 'print(42)');
  assert.equal(resultStatus(reopened, reopened.lastChild!.attrs.omiVisual), 'current');
  const moved = schema.node('doc', null, [reopened.lastChild!, reopened.firstChild!, reopened.child(1)]);
  const selected = EditorState.create({ doc: moved,
    selection: TextSelection.create(moved, moved.content.size - 1) });
  const edited = selected.apply(codeTransaction(selected, { kind: 'source', language: 'python', text: 'print(1200)' })!);
  const [target] = refreshTargets(edited);
  assert.equal(target?.linked, true);
  assert.equal(resultStatus(edited.doc, target!.data), 'outdated');
  assert.equal(resultStatus(selected.doc, target!.data), 'current');
  assert.equal(target?.pos, 0);
  assert.equal(target?.id, pair.doc.lastChild!.attrs.omiBlockId);
  const updated = edited.apply(codeTransaction(edited, { kind: 'output', refreshId: target!.id,
    output: { ...output, cells: [['Year', 'Count'], ['1700', '1200']] } }, 'Second editor')!);
  const versions = readResultHistory(updated.doc.firstChild!.attrs.omiVisual)!;
  assert.equal(versions.current?.actor, 'Second editor');
  assert.equal(versions.previous[0]?.change?.actor, 'First editor');
  assert.equal(versions.previous[0]?.change?.action, 'created');
  assert.equal(resultStatus(updated.doc, updated.doc.firstChild!.attrs.omiVisual), 'current');
  assert.equal(updated.doc.firstChild!.attrs.omiVisual.sourceCodeBlockId, sourceId);
  assert.equal(updated.doc.firstChild!.attrs.omiVisual.cells[1][1], '1200');
  assert.equal(updated.doc.lastChild!.attrs.omiHideFromPublication, true);
  manuscript.sections = projectContinuousManuscriptDocument(updated.doc.toJSON(), []);
  const html = renderHtmlArticle(manuscript).html;
  const xml = renderJatsArticle(manuscript).xml;
  assert.match(html, /data-chart-type="bar"/);
  assert.match(xml, /fig-type="chart"/);
  for (const text of [html, xml]) {
    assert.match(text, /1200/);
    assert.doesNotMatch(text, /print\(1200\)|omiHideFromPublication|sourceCodeBlockId|sourceCodeDigest|First editor|Second editor|resultHistory/);
  }
});

test('linking existing results uses the selected source ID, protects other links and supports undo', () => {
  const code = (id: string) => schema.node('codeBlock', { omiBlockId: id, language: 'sql' }, schema.text('SELECT 1'));
  const table = (id: string, sourceCodeBlockId?: string) => schema.node(OMI_VISUAL_NODE, {
    omiBlockId: id, omiBlockType: 'table', omiVisual: { kind: 'table', cells: [['1']], sourceCodeBlockId },
  });
  const doc = schema.node('doc', null, [code('a'), code('b'), table('old', 'a'), table('own', 'b'), table('new')]);
  const start = EditorState.create({ doc, selection: TextSelection.create(doc, code('a').nodeSize + 1), plugins: [history()] });
  const linked = (state: EditorState) => refreshTargets(state).filter(item => item.linked).map(item => item.id);
  assert.deepEqual(linked(start), ['own']);
  assert.equal(codeTransaction(start, { kind: 'link', targetId: 'old', enabled: false }), null);
  assert.equal(codeTransaction(start, { kind: 'link', targetId: 'missing', enabled: true }), null);
  const next = start.apply(codeTransaction(start, { kind: 'link', targetId: 'new', enabled: true })!);
  assert.deepEqual(linked(next), ['own', 'new']);
  const data = next.doc.lastChild!.attrs.omiVisual;
  assert.equal(resultStatus(next.doc, data), 'unverified');
  assert.equal(resultStatus(next.tr.insertText(' ').doc, data), 'outdated');
  const unlinked = next.apply(codeTransaction(next, { kind: 'link', targetId: 'new', enabled: false })!);
  assert.equal(unlinked.doc.lastChild!.attrs.omiVisual.sourceCodeDigest, undefined);
  assert.ok(undo(next, tr => assert.ok(next.apply(tr).doc.eq(start.doc))));
  const moved = next.apply(codeTransaction(next, { kind: 'link', targetId: 'old', enabled: true })!);
  assert.deepEqual(linked(moved), ['old', 'own', 'new']);
  const detached = moved.apply(codeTransaction(moved, { kind: 'link', targetId: 'own', enabled: false })!);
  assert.deepEqual(linked(detached), ['old', 'new']);
  assert.deepEqual(detached.doc.child(3).attrs.omiVisual, { kind: 'table', cells: [['1']] });
  const duplicate = schema.node('doc', null, [code('b'), code('b'), table('own', 'b')]);
  const ambiguous = EditorState.create({ doc: duplicate });
  assert.deepEqual(linked(ambiguous), []);
  assert.equal(resultStatus(duplicate, data), 'missingSource');
  assert.equal(codeTransaction(ambiguous, { kind: 'link', targetId: 'own', enabled: true }), null);
  const other = EditorState.create({ doc: schema.node('doc', null, [code('c'), table('own', 'b')]) });
  assert.deepEqual(linked(other), []);
});

test('output-only linking requires an embedded source, and guest data cannot create a link', () => {
  const blank = paragraphState(true);
  const output: OmiTableBlockData = { kind: 'table', cells: [['one']], sourceCodeBlockId: 'untrusted', sourceCodeDigest: 'forged',
    resultHistory: { previous: [{ cells: [['injected']] }] } };
  const detached = blank.apply(codeTransaction(blank, { kind: 'output', output })!);
  assert.equal(detached.doc.firstChild!.attrs.omiVisual.sourceCodeBlockId, undefined);
  assert.equal(detached.doc.firstChild!.attrs.omiVisual.sourceCodeDigest, undefined);
  assert.equal(codeTransaction(blank, { kind: 'output', output, linkSource: true }), null);
  const source = blank.apply(codeTransaction(blank, { kind: 'source', language: 'sql', text: 'SELECT 1' })!);
  const attached = source.apply(codeTransaction(source, { kind: 'output', output, linkSource: true })!);
  assert.equal(attached.doc.lastChild!.attrs.omiVisual.sourceCodeBlockId, 'original');
  assert.equal(attached.doc.lastChild!.attrs.omiVisual.resultHistory, undefined);
  assert.ok(source.doc.firstChild!.eq(attached.doc.firstChild!));
});

test('visibility changes are undoable and never change source text, block IDs, links or literal output', () => {
  const blank = paragraphState(true);
  assert.equal(codeTransaction(blank, { kind: 'visibility', hidden: true }), null);
  const source = blank.apply(codeTransaction(blank, { kind: 'source', language: 'python', text: 'print(123)' })!);
  const hidden = source.apply(codeTransaction(source, { kind: 'visibility', hidden: true })!);
  assert.ok(undo(hidden, tr => assert.ok(hidden.apply(tr).doc.eq(source.doc))));
  const shown = hidden.apply(codeTransaction(hidden, { kind: 'visibility', hidden: false })!);
  assert.ok(shown.doc.eq(source.doc));
  const result = hidden.apply(codeTransaction(hidden, { kind: 'both', text: 'print(124)', language: 'python', output: '124' })!);
  assert.equal(codeTransaction(result, { kind: 'visibility', hidden: true }), null);
  const manuscript = createTestManuscript();
  manuscript.sections = projectContinuousManuscriptDocument(result.doc.toJSON(), []);
  assert.equal(manuscript.sections[0]!.blocks[0]!.id, 'original');
  assert.match(manuscript.sections[0]!.blocks[0]!.content, /print\(124\)/);
  assert.match(renderHtmlArticle(manuscript).html, /language-output">124/);
  assert.doesNotMatch(renderHtmlArticle(manuscript).html, /print\(124\)/);
  manuscript.sections = projectContinuousManuscriptDocument(shown.doc.toJSON(), []);
  assert.doesNotMatch(manuscript.sections[0]!.blocks[0]!.content, /omiHideFromPublication/);
  assert.match(renderHtmlArticle(manuscript).html, /print\(123\)/);
});

test('linked results track individual approved runs, including unsaved drafts, undo and language changes', () => {
  const blank = paragraphState(true);
  const output: OmiTableBlockData = { kind: 'table', cells: [['1']] };
  const pair = blank.apply(codeTransaction(blank, { kind: 'both', output, linkSource: true, language: 'sql', text: 'SELECT 1' })!);
  const selectCode = (state: EditorState) => state.apply(state.tr.setSelection(TextSelection.create(state.doc, 1)));
  const source = selectCode(pair);
  const both = selectCode(source.apply(codeTransaction(source, { kind: 'output', output, linkSource: true })!));
  const statuses = (state: EditorState) => refreshTargets(state).map(item => resultStatus(state.doc, item.data));
  assert.deepEqual(statuses(both), ['current', 'current']);
  const hidden = both.apply(codeTransaction(both, { kind: 'visibility', hidden: true })!);
  assert.deepEqual(statuses(hidden), ['current', 'current']);
  const edited = hidden.apply(codeTransaction(hidden, { kind: 'source', language: 'sql', text: 'SELECT 2' })!);
  assert.deepEqual(statuses(edited), ['outdated', 'outdated']);
  const refreshId = refreshTargets(edited)[1]!.id;
  const refreshed = edited.apply(codeTransaction(edited, { kind: 'output', output: { ...output, cells: [['2']] }, refreshId })!);
  assert.deepEqual(statuses(refreshed), ['outdated', 'current']);
  assert.ok(undo(refreshed, tr => assert.deepEqual(statuses(refreshed.apply(tr)), ['outdated', 'outdated'])));
  const draft = edited.apply(codeTransaction(edited, { kind: 'output', output, refreshId, runDigest: sourceDigest('sql', 'SELECT 1') })!);
  assert.deepEqual(statuses(draft), ['outdated', 'outdated']);
  const reverted = selectCode(draft);
  assert.deepEqual(statuses(reverted.apply(codeTransaction(reverted, { kind: 'source', language: 'sql', text: 'SELECT 1' })!)), ['current', 'current']);
  assert.deepEqual(statuses(reverted.apply(codeTransaction(reverted, { kind: 'source', language: 'python', text: 'SELECT 1' })!)), ['outdated', 'outdated']);
});

function publicationExample(): OmiSection[] {
  const visual = { sourceCodeBlockId: 'code', sourceCodeDigest: sourceDigest('sql', 'SELECT 1'), cells: [['X', 'Y'], ['A', '1']] };
  return [{ id: 's1', title: 'Source', blocks: [
    { type: 'paragraph', id: 'code', content: JSON.stringify({ type: 'doc', content: [{ type: 'codeBlock',
      attrs: { language: 'sql', omiHideFromPublication: true }, content: [{ type: 'text', text: 'SELECT 2' }] }] }) },
    { type: 'table', id: 'table', content: '', visual: { ...visual, kind: 'table', caption: 'Data', headerRows: 1 } },
  ], children: [{ id: 's2', title: 'Charts', blocks: [
    { type: 'chart', id: 'chart', content: '', visual: { ...visual, kind: 'chart', chartType: 'line', showGrid: false } },
    { type: 'table', id: 'manual', content: '', visual: { kind: 'table', cells: [['X']] } },
  ] }] }];
}

test('publication scans nested results and executes a hidden shared source once, preserving independent settings', async () => {
  const sections = publicationExample();
  const results = checkResults(sections);
  assert.deepEqual(results.map(item => item.status), ['outdated', 'outdated']);
  let runs = 0;
  const plans = await previewResults(results, new AbortController().signal, async (language, text) => {
    runs++;
    assert.equal(language, 'sql');
    assert.equal(text, 'SELECT 2');
    return { status: 'done', output: 'X,Y\nA,2' };
  }, () => {});
  assert.equal(runs, 1);
  const updated = updatedSections(sections, plans)!;
  assert.deepEqual(checkResults(updated).map(item => item.status), ['current', 'current']);
  const [table, chart] = checkResults(updated).map(item => item.data);
  assert.equal(table?.caption, 'Data');
  assert.equal(chart?.kind === 'chart' && chart.chartType, 'line');
  assert.equal(chart?.kind === 'chart' && chart.showGrid, false);
  assert.equal(chart?.cells[1]?.[1], '2');
  assert.equal(results[0]!.data.cells[1]?.[1], '1');
  assert.equal(updatedSections(updated, plans), undefined);
  const changed = publicationExample();
  changed[0]!.blocks[0]!.content = changed[0]!.blocks[0]!.content.replace('SELECT 2', 'SELECT 3');
  assert.equal(updatedSections(changed, plans), undefined);
  assert.deepEqual(checkResults(updatedSections(sections, plans.slice(0, 1))!).map(item => item.status), ['current', 'outdated']);
});

test('publication never runs missing, ambiguous or current links and distinguishes unverified results', async () => {
  const sections = publicationExample();
  const blocks = sections[0]!.blocks;
  const table = blocks[1]!.visual as OmiTableBlockData;
  delete table.sourceCodeDigest;
  assert.equal(checkResults(sections)[0]?.status, 'unverified');
  table.sourceCodeDigest = sourceDigest('sql', 'SELECT 2');
  assert.equal(eligible(checkResults(sections)[0]!), false);
  blocks.push({ ...blocks[0]! });
  const results = checkResults(sections);
  assert.ok(results.every(item => item.status === 'missingSource'));
  assert.deepEqual(await previewResults(results, new AbortController().signal, async () => assert.fail(), () => {}), []);
  blocks.pop();
  blocks.shift();
  assert.ok(checkResults(sections).every(item => item.status === 'missingSource'));
});

test('publication leaves a selected batch untouched on cancellation, failure or incompatible chart data', async () => {
  const sections = publicationExample();
  const results = checkResults(sections);
  const controller = new AbortController();
  const run = (status: 'done' | 'failed') => previewResults(results, controller.signal,
    async () => ({ status, output: 'X,Y\nA,text' }), () => {});
  const proposals = await run('done');
  assert.ok('next' in proposals[0]!);
  assert.ok('error' in proposals[1]!);
  assert.equal(updatedSections(sections, proposals), undefined);
  assert.equal(updatedSections(sections, await run('failed')), undefined);
  controller.abort();
  await assert.rejects(run('done'), { name: 'AbortError' });
  assert.equal(checkResults(sections)[0]!.data.cells[1]?.[1], '1');
});

test('shared publication refuses an entire batch on a missing target, permission loss or disconnect', async () => {
  const Y = await import('yjs');
  const { watchSharedResults, sharedRefreshPending } = await import('../src/components/code/sharedResults.ts');
  const items = checkResults(publicationExample());
  const proposals = await previewResults(items, new AbortController().signal,
    async () => ({ status: 'done', output: 'X,Y\nA,2' }), () => {});
  const document = new Y.Doc();
  const root = document.getXmlFragment('root');
  const code = new Y.XmlElement('codeBlock');
  root.push([code]);
  code.setAttribute('omiBlockId', 'code');
  code.setAttribute('language', 'sql');
  code.push([new Y.XmlText('SELECT 2')]);
  const nodes = items.map(item => {
    const node = new Y.XmlElement('omiVisualBlock');
    root.push([node]);
    node.setAttribute('omiBlockId', item.id);
    node.setAttribute('omiVisual', item.data);
    return node;
  });
  const provider = { isAuthenticated: true, authorizedScope: 'read-write', synced: true, hasUnsyncedChanges: false };
  let allowed = true;
  const session = { actor: 'Editor', document, roots: ['root'], provider, mayWrite: () => allowed };
  const writer = watchSharedResults(session);
  try {
    allowed = false;
    assert.equal(await writer.apply(proposals, () => true), 'changed');
    allowed = true;
    provider.authorizedScope = 'readonly';
    assert.equal(await writer.apply(proposals, () => true), 'changed');
    provider.authorizedScope = 'read-write';
    assert.equal(await writer.apply(proposals, () => false), 'changed');
    provider.hasUnsyncedChanges = true;
    assert.equal(await writer.apply(proposals, () => true), 'changed');
    provider.hasUnsyncedChanges = false;
    const oversized = proposals.map((plan, index) => !index && 'next' in plan
      ? { ...plan, next: { ...plan.next, caption: 'x'.repeat(7 * 1024 * 1024) } } : plan);
    assert.equal(await writer.apply(oversized, () => true), 'tooLarge');
    const missing = proposals.map((plan, index) => index ? { ...plan, item: { ...plan.item, id: 'deleted' } } : plan);
    assert.equal(await writer.apply(missing, () => true), 'changed');
    assert.deepEqual(nodes.map(node => node.getAttribute('omiVisual')), items.map(item => item.data));
    document.once('update', () => { provider.synced = false; provider.hasUnsyncedChanges = true; });
    assert.equal(await writer.apply(proposals, () => true), 'unconfirmed');
    assert.equal(sharedRefreshPending(session), true);
    provider.synced = true;
    assert.equal(sharedRefreshPending(session), true);
    provider.hasUnsyncedChanges = false;
    assert.equal(sharedRefreshPending(session), false);
  } finally { writer.dispose(); document.destroy(); }
});

test('approved batch shares a timestamp and restoring any version keeps current layout and original digest', async () => {
  const sections = publicationExample();
  const items = checkResults(sections);
  const preview = await previewResults(items, new AbortController().signal,
    async () => ({ status: 'done', output: 'X,Y\nA,2' }), () => {});
  const updated = checkResults(updatedSections(sections, approvedResults(preview, 'Anna'))!);
  assert.ok(updated[0]!.data.resultHistory?.current?.at);
  assert.equal(updated[0]!.data.resultHistory?.current?.at, updated[1]!.data.resultHistory?.current?.at);
  for (const [i, item] of updated.entries()) {
    assert.equal(items[i]!.data.resultHistory, undefined);
    const styled = { ...item.data, caption: 'Current caption', cells: [['X', 'Y'], ['A', '7']] };
    const restored = restoredResult(styled, 0, 'Béla')!;
    assert.equal(restored.caption, 'Current caption');
    assert.equal(restored.sourceCodeDigest, items[i]!.data.sourceCodeDigest);
    assert.deepEqual(restored.cells, items[i]!.data.cells);
    assert.equal(restored.resultHistory!.previous[0]!.change!.actor, 'Anna');
    assert.deepEqual(restoredResult(restored, 0, 'Anna')!.cells, styled.cells);
    assert.deepEqual(restoredResult(restored, 1, 'Anna')!.cells, items[i]!.data.cells);
    assert.equal(restoredResult(restored, 2, 'Anna'), undefined);
    assert.equal(restoredResult({ ...restored, sourceCodeBlockId: undefined }, 0, 'Anna'), undefined);
  }
});

test('history limits, malformed snapshots and incompatible chart data are handled without code execution', () => {
  let data = checkResults(publicationExample())[0]!.data;
  for (let i = 0; i < 13; i++) data = recordResult(data, { ...data, cells: [[String(i)]] }, 'Editor');
  assert.equal(data.resultHistory!.previous.length, 10);
  assert.deepEqual(restoredResult(data, 9, 'Author')!.cells, [['2']]);
  const large = recordResult({ ...data, cells: [['x'.repeat(512 * 1024)]] }, data, 'Editor');
  assert.equal(large.resultHistory!.previous.length, 0);
  const chart = checkResults(publicationExample())[1]!.data;
  for (const cells of [[], [null], [['a'], ['b', 'c']], [['x','y'], ['a','invalid']]]) {
    const bad = { ...chart, resultHistory: { previous: [{ cells }] } } as OmiChartBlockData;
    assert.equal(restoredResult(bad, 0, 'Author'), undefined);
  }
  assert.equal(readResultHistory({ ...data, resultHistory: { previous: [],
    current: { at: 'bad', action: 'created', actor: 'A' } } }), undefined);
});

test('editable OMI saves the older cells and attribution and can restore them after reopening', async () => {
  const manuscript = createTestManuscript();
  const sections = publicationExample();
  const preview = await previewResults(checkResults(sections), new AbortController().signal,
    async () => ({ status: 'done', output: 'X,Y\nA,2' }), () => {});
  manuscript.sections = updatedSections(sections, approvedResults(preview, 'First editor'))!;
  const state = extractManuscriptState(manuscript);
  const envelope = createInitialVersioningEnvelope(state, { summary: 'Shared results', timestamp: state.updatedAt, completeness: 'complete' });
  const archive = await buildOmiContainer({ ...state, ...envelope });
  assert.equal(archive.validForExport, true, JSON.stringify(archive.diagnostics));
  const loaded = await inspectOmiContainer(archive.bytes);
  assert.equal(loaded.validForImport, true, JSON.stringify(loaded.diagnostics));
  const items = checkResults(loaded.manuscript!.sections);
  assert.equal(items.length, 2);
  for (const { data } of items) {
    assert.equal(data.resultHistory?.current?.actor, 'First editor');
    assert.equal(data.cells[1]![1], '2');
    assert.equal(restoredResult(data, 0, 'Next editor')!.cells[1]![1], '1');
  }
});

test('result comparison distinguishes missing and blank cells without mutating either version', () => {
  const previous = [['Name', 'Total'], ['A', '1'], ['B', '2'], ['C', '']];
  const current = [['Name', 'Total', 'Notes'], ['A', '1', ''], ['B', '3', 'OK']];
  const snapshot = structuredClone([previous, current]);
  const diff = compareResults(previous, current);
  assert.deepEqual(diff.counts, { same: 5, modified: 1, removed: 2, added: 3 });
  assert.equal(diff.rows[1][2].change, 'added');
  assert.equal(diff.rows[3][1].change, 'removed');
  assert.deepEqual([previous, current], snapshot);
  assert.equal(compareResults(current, current).changedRows.size, 0);
  const sparse = compareResults(Array.from({ length: 10000 }, () => ['']), [Array(10000).fill('')]);
  assert.equal(sparse.rows.flat().length, 19999);
});

test('chart comparison includes header edits, scatter coordinates, missing series and late changes on a shared scale', () => {
  const previous = [['Name', 'X', 'Y'], ...Array.from({ length: 24 }, (_, i) => [String(i), '0', '-2'])];
  const current = structuredClone(previous);
  current[1][0] = 'Changed';
  current[24][1] = '2,5';
  const { points, position } = compareChart(compareResults(previous, current));
  assert.equal(points.length, 48);
  assert.deepEqual(points.filter(p => p.change === 'modified').map(p => [p.cell.row, p.cell.column]),
    [[1, 1], [1, 2], [24, 1]]);
  assert.equal(points[46].after, 2.5);
  assert.equal(position(-2), 0);
  assert.equal(position(2.5), 100);
  assert.ok(position(0) > 0 && position(0) < 100);
  const renamed = compareChart(compareResults([['', 'a', 'b'], ['X', '', 'n/a']], [['', 'new'], ['X', '']]));
  assert.deepEqual(renamed.points.map(p => p.change), ['modified', 'removed']);
  assert.ok(renamed.points.every(p => p.before === undefined && p.after === undefined));
  assert.equal(renamed.position(0), 50);
});

test('all ten chart previews mark source coordinates only when a comparison requests them', async () => {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { ChartPreview } = await import('../src/components/ChartPreview.tsx');
  for (const chartType of Object.keys(chartLabels) as OmiChartBlockData['chartType'][]) {
    const cells = chartType === 'scatter' ? [['Name', 'X', 'Y'], ['A', '1', '2'], ['B', '3', '4']] :
      [['Name', 'Total'], ['A', '1'], ['B', '2']];
    const props = { data: { kind: 'chart' as const, chartType, cells }, emptyLabel: '' };
    const plain = renderToStaticMarkup(createElement(ChartPreview, props));
    const marked = renderToStaticMarkup(createElement(ChartPreview, { ...props,
      marker: (r, c, x, y) => r === 2 ? createElement('circle', { 'data-highlight': c, cx: x, cy: y }) : null }));
    assert.doesNotMatch(plain, /data-highlight/);
    assert.match(marked, chartType === 'scatter' ? /data-highlight="2"/ : /data-highlight="1"/, chartType);
    assert.doesNotMatch(marked, /NaN|Infinity/);
  }
});

test('key matching ignores permutations and keeps heading rows out of both indexes', () => {
  const keys = { columns: [1], headerRows: 2 };
  const old = [['', 'ID'], ['Count', 'ID'], ['4', '01'], ['5', '1'], ['6', 'ID'], ['7', '__proto__']];
  const current = [old[0], old[1], old[4], old[5], old[3], old[2]];
  const snapshot = structuredClone([old, current]);
  assert.ok(compareResults(old, current).changedRows.size);
  const diff = compareResults(old, current, keys);
  assert.equal(diff.issue, undefined);
  assert.equal(diff.changedRows.size, 0);
  assert.equal(diff.counts.same, 12);
  assert.deepEqual(diff.previousRows, [0, 1, 5, 4, 2, 3]);
  assert.deepEqual([old, current], snapshot);
  const noHeading = compareResults([['A'], ['a']], [['a'], ['A']], { columns: [0], headerRows: 0 });
  assert.equal(noHeading.changedRows.size, 0);
  assert.equal(noHeading.pairs[0].before, 1);
});

test('added and removed keys are separate rows and chart values follow their original category', () => {
  const old = [['Item', 'Value'], ['A', '1'], ['B', '2'], ['C', '3']];
  const current = [['Item', 'Value'], ['C', '5'], ['D', '2'], ['A', '1']];
  const diff = compareResults(old, current, { columns: [0], headerRows: 1 });
  assert.deepEqual(diff.counts, { added: 2, removed: 2, modified: 1, same: 5 });
  assert.deepEqual(diff.previousRows, [0, 3, 4, 1]);
  assert.deepEqual(diff.currentRows, [0, 1, 2, 3]);
  assert.deepEqual(compareChart(diff).points.map(p => [p.change, p.before, p.after]), [
    ['modified', 3, 5], ['added', undefined, 2], ['same', 1, 1], ['removed', 2, undefined],
  ]);
});

test('an ambiguous or blank key in either version reports the row and produces no partial comparison', () => {
  const valid = [['ID'], ['1'], ['2']];
  for (const [value, reason] of [['1', 'duplicate'], ['', 'blank'], ['  ', 'blank']]) {
    const invalid = [['ID'], ['1'], [value]];
    for (const side of ['previous', 'current']) {
      const diff = compareResults(side === 'previous' ? invalid : valid, side === 'current' ? invalid : valid,
        { columns: [0], headerRows: 1 });
      assert.deepEqual(diff.issue, { side, row: 2, reason });
      assert.deepEqual(diff.rows, []);
    }
  }
});

test('autosave preserves ProseMirror equality for linked results without optional labels', () => {
  const data = readDataOutput('Year,Count\n1700,42\n', 'sql')!;
  const initial = paragraphState(true);
  for (const output of [tableResult(data, true), chartResult(data, true, 'line')!, chartResult(data, true, 'scatter')!]) {
    const pair = initial.apply(codeTransaction(initial, { kind: 'both', output, linkSource: true,
      hideFromPublication: true, language: 'sql', text: 'SELECT 1700, 42' })!);
    const persisted = schema.nodeFromJSON(JSON.parse(JSON.stringify(pair.doc.toJSON())));
    assert.ok(pair.doc.eq(persisted), output.kind);
  }
  const labeled = chartResult({ ...data, title: 'Years', caption: 'Data' }, true, 'bar')!;
  assert.equal(labeled.title, 'Years');
  assert.equal(labeled.caption, 'Data');
});

test('composite keys preserve exact tuple boundaries, duplicates and blank components', () => {
  const keys = { columns: [0, 1, 2], headerRows: 1 };
  const old = [['Place', 'Group', 'Year', 'N'], ['A|B', 'C', '01', '3'], ['A', 'B|C', '01', '2'],
    ['A', 'B|C', '1', '4'], ['A', 'B|C', '1 ', '7']];
  const current = [old[0], old[4], old[2], old[1], old[3]];
  assert.equal(compareResults(old, current, keys).changedRows.size, 0);
  assert.deepEqual(compareResults(old, [...current, old[3]], keys).issue, { side: 'current', row: 5, reason: 'duplicate' });
  assert.deepEqual(compareResults([...old, ['A', ' ', '1', '2']], current, keys).issue,
    { side: 'previous', row: 5, reason: 'blank' });
  const changed = compareResults(old, [old[0], ['A', 'B|C', '1', '5'], ['A', 'B|C', '3', '4']], keys);
  assert.deepEqual(changed.counts, { modified: 1, same: 7, removed: 12, added: 4 });
  assert.deepEqual(changed.pairs.slice(1, 3), [{ before: 3, after: 1 }, { before: undefined, after: 2 }]);
});

test('OMI project round-trip preserves named sources and links while publication excludes filenames', async () => {
  const project = createBlankManuscript({ kind: 'project', title: ' Census ', locale: 'hu',
    project: { notes: 'Parish records', language: 'python' },
    author: { displayName: 'Author', email: 'author@example.test' } });
  assert.equal(project.contributions[0].targetId, project.sections[0].id);
  assert.equal(project.documentStructure?.volumeKind, undefined);
  const doc = schema.nodeFromJSON(buildContinuousManuscriptDocument(project.sections));
  assert.equal(doc.lastChild!.attrs.omiSourceName, 'main.py');
  assert.equal(doc.firstChild!.textContent, 'Parish records');
  const initial = EditorState.create({ doc, selection: TextSelection.create(doc, doc.firstChild!.nodeSize + 1) });
  const first = initial.apply(codeTransaction(initial, { kind: 'source', language: 'python', text: 'print(42)' })!);
  const appended = first.apply(codeTransaction(first, { kind: 'both', output: { kind: 'table', cells: [['42']] },
    language: 'sql', text: 'SELECT 42', sourceName: 'census.sql', linkSource: true }, undefined, true)!);
  assert.equal(appended.doc.child(1).textContent, 'print(42)');
  const state = extractManuscriptState(project);
  state.sections = projectContinuousManuscriptDocument(appended.doc.toJSON(), state.sections);
  const archive = await buildOmiContainer({ ...state, ...createInitialVersioningEnvelope(state,
    { summary: 'Project', timestamp: state.updatedAt, completeness: 'complete' }) });
  assert.ok(archive.validForExport, JSON.stringify(archive.diagnostics));
  const loaded = await inspectOmiContainer(archive.bytes);
  assert.ok(loaded.validForImport, JSON.stringify(loaded.diagnostics));
  const saved = loaded.manuscript!;
  assert.equal(saved.documentStructure?.kind, 'project');
  assert.equal(saved.title, 'Census');
  const reopened = schema.nodeFromJSON(buildContinuousManuscriptDocument(saved.sections));
  assert.equal(reopened.child(2).attrs.omiSourceName, 'census.sql');
  assert.equal(reopened.lastChild!.attrs.omiVisual.sourceCodeBlockId, reopened.child(2).attrs.omiBlockId);
  assert.equal(resultStatus(reopened, reopened.lastChild!.attrs.omiVisual), 'current');
  assert.doesNotMatch(JSON.stringify(publicPublicationManuscript(saved).sections), /omiSourceName|census\.sql/);
  assert.match(JSON.stringify(saved.sections), /census\.sql/);
});

test('comparison preferences are private to each user and result and reject incompatible headings or storage', () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const storage = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  } });
  try {
    const cells = [['Place', 'Year', 'Count'], ['Archive', '1993', '4']];
    const pref = (user = 'Person', doc = 'Manuscript', block = 'Block', data = cells, width = 3) =>
      comparisonPreference(user, doc, block, 'table', data, 1, width);
    assert.ok(pref().save([0, 1]));
    assert.deepEqual(pref().read().columns, [0, 1]);
    assert.doesNotMatch(JSON.stringify([...storage]), /Person|Manuscript|Block|Place|Year|Archive/);
    assert.deepEqual(pref('Other').read().columns, []);
    assert.deepEqual(pref('Person', 'Other').read().columns, []);
    assert.deepEqual(pref('Person', 'Manuscript', 'Other').read().columns, []);
    assert.equal(pref(undefined, undefined, undefined, [['Year', 'Place', 'Count']]).read().unavailable, true);
    assert.equal(pref(undefined, undefined, undefined, cells, 1).read().unavailable, true);
    assert.deepEqual(pref().read().columns, [0, 1]);
    assert.ok(pref().save([]));
    assert.equal(storage.size, 0);
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('disabled'); } });
    assert.equal(pref().save([0]), false);
    assert.deepEqual(pref().read().columns, []);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

const ghRepo = { id: 21, name: 'team/code', branch: 'main', branches: ['main'], private: true };
const ghListing: Listing = {
  head: 'a'.repeat(40), refId: 'ref', repo: ghRepo, branch: 'main', folder: 'research',
  files: [], folders: [], blocked: [], newFolder: false,
};

test('GitHub paths exclude hosts, workflow folders, aliases and traversal before sending any token', async t => {
  const request = t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected'); });
  const api = github('example_12345', new AbortController().signal);
  assert.equal(parseRepo('https://github.com/team/code.git'), 'team/code');
  for (const name of ['https://example.com/team/code', 'https://github.com@other.org/repo', 'team/..', 'a/b/c', 'team/a?b']) {
    await assert.rejects(api.repository(name), { code: 'invalid' });
  }
  for (const folder of ['.github/workflows', '/src', 'a/../b', 'foo\\bar', 'src/\u202e']) {
    await assert.rejects(api.list(ghRepo, 'main', folder), { code: 'invalid' });
  }
  for (const name of ['.env', 'src/part.py', '.hidden.ts', 'file.exe', 'a\u0000.md']) assert.equal(sourceFile(name), false);
  assert.equal(request.mock.callCount(), 0);
});

test('GitHub pair selection blocks collisions and executable writes, omits output and rejects binary, oversized and mixed backups', async () => {
  const source = (name: string, id: string, language = 'python') =>
    schema.node('codeBlock', { language, omiSourceName: name, omiBlockId: id }, schema.text('old'));
  const doc = schema.node('doc', null, [source('a.py', 'a'), source('A.py', 'b'), source('out.txt', 'o', 'output'), source('link.py', 'c')]);
  const remote = { name: 'a.py', sha: 'b'.repeat(40), size: 2, executable: false };
  const exec = { ...remote, name: 'main.py', executable: true };
  const listing = { ...ghListing, files: [remote, exec], blocked: ['link.py'] };
  const { pairs } = sourcePairs(doc, listing);
  assert.deepEqual(pairs.map(item => item.name), ['main.py']);
  await assert.rejects(reviewSources(pairs, async () => new Uint8Array([0, 1])), { code: 'binary' });
  await assert.rejects(reviewSources(pairs, async () => new Uint8Array([255])), { code: 'binary' });
  await assert.rejects(reviewSources([{ name: 'x', remote: { ...exec, size: codeLimit + 1 } }], async () => assert.fail()), { code: 'limit' });
  const api = github('example_12345', new AbortController().signal);
  const bytes = new Uint8Array();
  for (const files of [['main.py'], ['link.py'], ['new.py', 'backup.omi'], ['code.js', 'CODE.js']]) {
    await assert.rejects(api.commit(listing, files.map(name => ({ name, bytes })), 'test', () => {}), { code: 'invalid' });
  }
});

test('GitHub preview retains BOM and CRLF on push and updates linked sources as a single undoable edit', async () => {
  const old = schema.node('codeBlock', { language: 'python', omiSourceName: 'main.py', omiBlockId: 'source',
    omiSectionId: 's1', omiHideFromPublication: true }, schema.text('a\nb'));
  const state = EditorState.create({ doc: schema.node('doc', null, [old]), plugins: [history()] });
  const files = ['main.py', 'new.js'].map(name => ({ name, sha: 'c'.repeat(40), size: 8, executable: false }));
  const { pairs } = sourcePairs(state.doc, { ...ghListing, files });
  const result = await reviewSources(pairs, async item => new TextEncoder().encode(item.name === 'main.py' ? '\uFEFFa\r\nz' : 'demo()'));
  assert.equal(Buffer.from(result[0]!.bytes!).toString(), '\uFEFFa\r\nb');
  const next = state.apply(pullSources(state, result));
  assert.deepEqual(next.doc.firstChild?.attrs, old.attrs);
  assert.equal(next.doc.firstChild?.textContent, 'a\nz');
  assert.equal(next.doc.lastChild?.attrs.language, 'javascript');
  assert.equal(next.doc.lastChild?.attrs.omiHideFromPublication, true);
  assert.equal(next.doc.lastChild?.attrs.omiSourceName, 'new.js');
  assert.throws(() => pullSources(next, result), { code: 'stale' });
  assert.equal(undo(next, tr => assert.ok(next.apply(tr).doc.eq(state.doc))), true);
});

test('GitHub revalidates visibility, head and local state, then sends one atomic commit without retry', async t => {
  let writes = 0;
  let privateRepo = false;
  let head = ghListing.head;
  const data = (body: unknown) => new Response(JSON.stringify(body));
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(init.redirect, 'error');
    assert.equal(init.credentials, 'omit');
    assert.equal(init.cache, 'no-store');
    assert.ok(url.startsWith('https://api.github.com/'));
    if (url.endsWith('git/ref/heads/main')) return data({ ref: 'refs/heads/main', node_id: 'ref', object: { sha: head, type: 'commit' } });
    if (url.endsWith('repos/team/code')) return data({ id: 21, private: privateRepo });
    assert.equal(url, 'https://api.github.com/graphql');
    writes++;
    const { input } = JSON.parse(String(init.body)).variables;
    assert.equal(input.expectedHeadOid, ghListing.head);
    assert.deepEqual(input.fileChanges.additions.map((item: { path: string }) => item.path), ['research/a.py', 'research/b.js']);
    throw new Error('connection lost');
  });
  const api = github('example_12345', new AbortController().signal);
  const send = (check = () => {}) => api.commit(ghListing, ['a.py', 'b.js'].map(name => ({ name, bytes: new Uint8Array([65]) })), 'Review', check);
  await assert.rejects(send(), { code: 'changed' });
  privateRepo = true;
  head = 'd'.repeat(40);
  await assert.rejects(send(), { code: 'changed' });
  head = ghListing.head;
  await assert.rejects(send(() => { throw new GitHubError('stale'); }), { code: 'stale' });
  assert.equal(writes, 0);
  await assert.rejects(send(), { code: 'unknown' });
  assert.equal(writes, 1);
});

test('GitHub backup rejects corrupt data and a different project at the same path', async () => {
  const project = createBlankManuscript({ kind: 'project', title: 'Census', locale: 'hu' });
  const { bytes } = await buildOmiContainer(project);
  await inspectProject(bytes, project.id);
  await assert.rejects(inspectProject(bytes, 'another-id'), { code: 'packageError' });
  await assert.rejects(inspectProject(bytes.slice(0, 50)), { code: 'packageError' });
});

test('GitHub walks pinned folder trees without following symlinks or accepting truncated directories', async t => {
  const root = 'b'.repeat(40);
  const child = 'c'.repeat(40);
  const sha = 'd'.repeat(40);
  let truncated = false;
  const responses = new Map([
    ['ref/heads/main', { ref: 'refs/heads/main', node_id: 'REF', object: { sha: ghListing.head, type: 'commit' } }],
    ['commits/' + ghListing.head, { sha: ghListing.head, tree: { sha: root } }],
    ['trees/' + root, { sha: root, truncated: false, tree: [
      { path: 'src', sha: child, type: 'tree', mode: '040000' },
      { path: 'alias', sha, type: 'blob', mode: '120000', size: 3 },
    ] }],
    ['trees/' + child, { sha: child, truncated: false, tree: [
      { path: 'file.py', sha, type: 'blob', mode: '100644', size: 2 },
      { path: 'link.js', sha, type: 'blob', mode: '120000', size: 2 },
    ] }],
    ['blobs/' + sha, { sha, size: 2, content: 'NDI=', encoding: 'base64' }],
  ]);
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal((init.headers as Record<string, string>).Authorization, undefined);
    const key = url.replace('https://api.github.com/repos/team/code/git/', '');
    return new Response(JSON.stringify(truncated && key === 'trees/' + child ? { ...responses.get(key), truncated } : responses.get(key)));
  });
  const api = github('', new AbortController().signal);
  const listing = await api.list(ghRepo, 'main', 'src');
  assert.deepEqual(listing.blocked, ['link.js']);
  assert.deepEqual(listing.files.map(file => file.name), ['file.py']);
  assert.equal(new TextDecoder().decode(await api.read(listing, listing.files[0]!)), '42');
  assert.equal((await api.list(ghRepo, 'main', 'src/next')).newFolder, true);
  await assert.rejects(api.list(ghRepo, 'main', 'alias'), { code: 'invalid' });
  await assert.rejects(api.list(ghRepo, 'main', 'SRC'), { code: 'invalid' });
  truncated = true;
  await assert.rejects(api.list(ghRepo, 'main', 'src'), { code: 'limit' });
});

test('project batch refresh fingerprints only the imported files and guards newer revisions', async () => {
  const sections = publicationExample();
  const blocks = sections[0]!.blocks;
  const source = (id: string, name: string, text: string) => ({
    ...blocks[0]!, id, content: JSON.stringify({ type: 'doc', content: [{ type: 'codeBlock',
      attrs: { language: 'sql', omiSourceName: name, omiHideFromPublication: true },
      content: [{ type: 'text', text }] }] }),
  });
  blocks[0] = source('code', 'main.sql', '-- omi:include data.sql\nSELECT * FROM t;');
  blocks.push(source('helper', 'data.sql', 'CREATE TABLE t AS SELECT 42 AS x;'), source('other', 'unused.sql', 'SELECT 99;'));
  const signal = new AbortController().signal;
  const checked = checkResults(sections, true);
  let count = 0;
  const plans = await previewResults(checked, signal, async (_language, text, files) => {
    count++;
    assert.equal(files![0]!.source, text);
    assert.deepEqual(files!.map(f => f.name), ['main.sql', 'data.sql', 'unused.sql']);
    return { status: 'done', output: 'X,Y\nA,42', inputs: ['data.sql'] };
  }, () => {});
  assert.equal(count, 1);
  const updated = updatedSections(sections, approvedResults(plans, 'First'))!;
  assert.deepEqual(checkResults(updated, true).map(r => r.status), ['current', 'current']);
  const changed = structuredClone(sections);
  changed[0]!.blocks[2]!.content = changed[0]!.blocks[2]!.content.replace('42', '43');
  assert.equal(updatedSections(changed, plans), undefined);
  updated[0]!.blocks[3]!.content = updated[0]!.blocks[3]!.content.replace('99', '42');
  assert.deepEqual(checkResults(updated, true).map(r => r.status), ['current', 'current']);
  updated[0]!.blocks[2]!.content = changed[0]!.blocks[2]!.content;
  const stale = checkResults(updated, true);
  assert.deepEqual(stale.map(r => r.status), ['outdated', 'outdated']);
  const next = await previewResults(stale, signal, async () =>
    ({ status: 'done', output: 'X,Y\nA,43', inputs: ['data.sql'] }), () => {});
  const refreshed = updatedSections(updated, approvedResults(next, 'Second'))!;
  const manuscript = createBlankManuscript({ kind: 'project', title: 'Linked', locale: 'hu',
    author: { displayName: 'Author', email: 'author@example.test' } });
  manuscript.sections = refreshed;
  const state = extractManuscriptState(manuscript);
  const archive = await buildOmiContainer({ ...state, ...createInitialVersioningEnvelope(state,
    { summary: 'Multi-file', timestamp: state.updatedAt, completeness: 'complete' }) });
  assert.ok(archive.validForExport, JSON.stringify(archive.diagnostics));
  const loaded = await inspectOmiContainer(archive.bytes);
  assert.ok(loaded.validForImport, JSON.stringify(loaded.diagnostics));
  const saved = loaded.manuscript!;
  assert.doesNotMatch(JSON.stringify(publicPublicationManuscript(saved).sections), /sourceCodeInputs|data\.sql|sourceCodeDigest|sourceCodeRun/);
  for (const item of checkResults(saved.sections, true)) {
    assert.equal(item.data.sourceCodeRun?.inputs[0]?.path, 'data.sql');
    assert.equal(item.status, 'current');
    assert.deepEqual(item.data.sourceCodeInputs, ['data.sql']);
    const old = restoredResult(item.data, 0, 'Third')!;
    assert.deepEqual(old.sourceCodeInputs, ['data.sql']);
    assert.equal(old.cells[1]![1], '42');
  }
});

test('shared project batch verifies imported code against the live Yjs document before writing either visual', async () => {
  const Y = await import('yjs');
  const { watchSharedResults } = await import('../src/components/code/sharedResults.ts');
  const sections = publicationExample();
  const blocks = sections[0]!.blocks;
  const source = (id: string, text: string) => ({
    ...blocks[0]!, id, content: JSON.stringify({ type: 'doc', content: [{ type: 'codeBlock',
      attrs: { language: 'sql', omiSourceName: id + '.sql' }, content: [{ type: 'text', text }] }] }),
  });
  blocks[0] = source('code', '-- omi:include data.sql\nSELECT * FROM t;');
  blocks.push(source('data', 'CREATE TABLE t AS SELECT 42 AS x;'));
  const items = checkResults(sections, true);
  const plans = await previewResults(items, new AbortController().signal,
    async () => ({ status: 'done', output: 'X,Y\nA,42', inputs: ['data.sql'] }), () => {});
  for (const changed of [true, false]) {
    const document = new Y.Doc();
    const root = document.getXmlFragment('project');
    for (const file of items[0]!.source!.project!) {
      const code = new Y.XmlElement('codeBlock');
      root.push([code]);
      code.setAttribute('omiBlockId', file.id);
      code.setAttribute('omiSourceName', file.name);
      code.setAttribute('language', file.language);
      code.push([new Y.XmlText(changed && file.id === 'data' ? 'SELECT 9' : file.source)]);
    }
    const nodes = items.map(item => {
      const node = new Y.XmlElement('omiVisualBlock');
      root.push([node]);
      node.setAttribute('omiBlockId', item.id);
      node.setAttribute('omiVisual', item.data);
      return node;
    });
    const provider = { isAuthenticated: true, authorizedScope: 'read-write', synced: true, hasUnsyncedChanges: false };
    const writer = watchSharedResults({ actor: 'Editor', document, roots: ['project'], provider, mayWrite: () => true });
    try {
      assert.equal(await writer.apply(approvedResults(plans, 'Editor'), () => true), changed ? 'changed' : 'applied');
      for (const node of nodes) {
        const data = node.getAttribute('omiVisual') as unknown as OmiTableBlockData;
        assert.equal(data.cells[1]![1], changed ? '1' : '42');
        assert.deepEqual(data.sourceCodeInputs, changed ? undefined : ['data.sql']);
      }
    } finally { writer.dispose(); document.destroy(); }
  }
});

test('reviewing a run requires an exact project snapshot with the same entry and unique IDs', () => {
  const main = { id: 'm', name: 'main.py', language: 'python' as const, source: 'import calc' };
  const helper = { id: 'c', name: 'calc.py', language: 'python' as const, source: 'n=42' };
  const other = { ...helper, name: 'other.py', id: 'o' };
  const files = [main, helper, other];
  assert.ok(matchesRunSources(files, [main, other, { ...helper }]));
  assert.ok(!matchesRunSources([], []));
  assert.ok(!matchesRunSources(files, [helper, main, other]));
  assert.ok(!matchesRunSources(files, [main, helper]));
  assert.ok(!matchesRunSources(files, [main, helper, helper]));
  assert.ok(!matchesRunSources([main, helper, helper], files));
  for (const change of [{ id: 'copy' }, { name: 'renamed.py' }, { language: 'lua' as const }, { source: 'n=43' }]) {
    assert.ok(!matchesRunSources(files, [main, { ...helper, ...change }, other]));
  }
});

test('a preview source ID belongs only to a new block and cannot replace a stored ID', () => {
  const state = paragraphState();
  const insert = { kind: 'source' as const, language: 'python' as const, text: 'n = 42',
    sourceName: 'calc.py', hideFromPublication: true, appendId: 'draft-id' };
  assert.equal(codeTransaction(state, insert), null);
  for (const appendId of ['', ' ', 'original']) {
    assert.equal(codeTransaction(state, { ...insert, appendId }, undefined, true), null);
  }
  const next = state.apply(codeTransaction(state, insert, undefined, true)!);
  assert.equal(next.doc.lastChild!.attrs.omiBlockId, 'draft-id');
  assert.equal(next.doc.lastChild!.attrs.omiSourceName, 'calc.py');
  assert.equal(next.doc.lastChild!.attrs.omiHideFromPublication, true);
  assert.equal(codeTransaction(next, insert, undefined, true), null);
  assert.ok(undo(next, tr => assert.ok(next.apply(tr).doc.eq(state.doc))));
});

test('project rename preserves block identity and hidden flags, rejects stale edits and undoes the entire change', () => {
  const block = (id: string, text: string) => schema.node('codeBlock', {
    omiBlockId: id, omiSourceName: id + '.py', language: 'python', omiHideFromPublication: true,
  }, schema.text(text));
  const first = block('first', 'import x');
  const doc = schema.node('doc', null, [first, block('x', 'n=1'), block('last', 'from x import n')]);
  const start = EditorState.create({ doc, selection: TextSelection.create(doc, first.nodeSize + 1), plugins: [history()] });
  const action = { kind: 'rename' as const, id: 'x', previous: 'x.py', name: 'totals.py', text: 'n=42',
    edits: [{ index: 1, from: 7, to: 8, before: 'x', after: 'totals as x' },
      { index: 2, from: 5, to: 6, before: 'x', after: 'totals' }] };
  for (const bad of [{ id: 'last' }, { previous: 'wrong.py' }, { name: 'last.py' },
    { edits: [action.edits[0]!, { ...action.edits[1]!, before: 'y' }] }]) {
    assert.equal(codeTransaction(start, { ...action, ...bad }), null);
  }
  const changed = start.apply(codeTransaction(start, action)!);
  assert.deepEqual(changed.doc.children.map(node => node.textContent), ['import totals as x', 'n=42', 'from totals import n']);
  assert.equal(changed.doc.child(1).attrs.omiSourceName, 'totals.py');
  assert.deepEqual(changed.doc.children.map(node => node.attrs.omiBlockId), ['first', 'x', 'last']);
  assert.ok(changed.doc.children.every(node => node.attrs.omiHideFromPublication));
  assert.ok(undo(changed, tr => assert.ok(changed.apply(tr).doc.eq(doc))));
});

test('draft result preview distinguishes fresh, stale, restored and unknown links without modifying them', () => {
  const entry = { id: 'm', name: 'main.py', language: 'python' as const, source: 'import helper' };
  const helper = { id: 'h', name: 'helper.py', language: 'python' as const, source: 'from calc import n' };
  const calc = { id: 'c', name: 'calc.py', language: 'python' as const, source: 'n = 41' };
  const next = { ...calc, source: 'n = 42' };
  const saved = [entry, helper, calc];
  const draft = [next, entry, helper];
  const inputs = ['helper.py', 'calc.py'];
  const base = sourceDigest(entry.language, entry.source);
  const old = runDigest(base, inputs, saved);
  const updated = runDigest(base, inputs, [entry, helper, next]);
  const table = { kind: 'table' as const, cells: [['N'], ['41']], sourceCodeBlockId: 'm', sourceCodeInputs: inputs };
  const targets = [
    { ...table, sourceCodeDigest: old },
    { ...table, sourceCodeDigest: updated },
    { ...table, sourceCodeDigest: 'previous' },
    { ...table, sourceCodeDigest: undefined },
    { ...table, sourceCodeBlockId: 'gone' },
    { ...table, sourceCodeBlockId: undefined },
    { ...table, sourceCodeInputs: ['helper.py'], sourceCodeDigest: runDigest(base, ['helper.py'], saved) },
  ].map((data, pos) => ({ id: String(pos), data, pos, linked: false }));
  const snapshot = structuredClone(targets);
  assert.deepEqual(previewResultStatus(saved, draft, targets).map(r => [r.id, r.before, r.after]), [
    ['0', 'current', 'outdated'], ['1', 'outdated', 'current'], ['2', 'outdated', 'outdated'],
    ['3', 'unverified', 'unverified'], ['4', 'missingSource', 'missingSource'], ['6', 'current', 'current'],
  ]);
  assert.deepEqual(targets, snapshot);
  assert.equal(previewResultStatus(saved, [...draft, entry], targets)[0]!.after, 'missingSource');
});

test('preview and publication agree when an import disappears, is shadowed or becomes ambiguous', () => {
  const entry = { id: 'm', name: 'main.ts', language: 'typescript' as const, source: 'import "./calc"' };
  const helper = { id: 'h', name: 'calc.ts', language: 'typescript' as const, source: 'export const n = 1' };
  const shadow = { id: 's', name: 'calc.js', language: 'javascript' as const, source: 'export const n = 2' };
  const saved = [entry, helper];
  for (const [inputs, change] of [
    [['./calc'], [shadow, ...saved]],
    [['./calc.js'], [shadow, ...saved]],
    [['./calc'], [{ ...helper, name: 'renamed.ts' }, entry]],
    [['./calc'], [{ ...entry, name: 'other.ts' }, helper]],
  ] as [string[], SourceUnit[]][]) {
    const data: OmiChartBlockData = { kind: 'chart', chartType: 'line', showGrid: false, cells: [['X', 'N'], ['A', '1']],
      sourceCodeBlockId: entry.id, sourceCodeInputs: inputs,
      sourceCodeDigest: runDigest(sourceDigest(entry.language, entry.source), inputs, saved) };
    const [row] = previewResultStatus(saved, change, [{ id: 'chart', data, pos: 0, linked: false }]);
    assert.equal(row!.before, 'current');
    assert.equal(row!.after, 'outdated');
    const sections = publicationExample();
    sections[0]!.blocks = change.map(file => ({ type: 'paragraph', id: file.id,
      content: JSON.stringify({ type: 'doc', content: [{ type: 'codeBlock', attrs: { language: file.language,
        omiSourceName: file.name }, content: [{ type: 'text', text: file.source }] }] }) }));
    sections[0]!.children = [];
    sections[0]!.blocks.push({ id: 'chart', type: 'chart', content: '', visual: data });
    assert.equal(checkResults(sections, true)[0]!.status, row!.after);
  }
});

test('branch reconciliation keeps unrelated edits and refuses unanswered overlaps', () => {
  const ours = 'top\r\nours\r\nmiddle\r\nend';
  const ancestor = 'top\r\nbase\r\nmiddle\r\nend';
  const theirs = 'top\r\ntheirs\r\nmiddle\r\nnew';
  const file = { path: 'a.js', ours, ancestor, theirs, parts: reconcile(ours, ancestor, theirs) };
  const conflict = file.parts.find((part): part is Conflict => typeof part !== 'string')!;
  assert.equal(assembled(file, new Map()), undefined);
  assert.equal(assembled(file, new Map([[conflict, conflict.ours]])), 'top\r\nours\r\nmiddle\r\nnew');
  assert.equal(assembled(file, new Map([[conflict, null]])), undefined);
  assert.equal(assembled(file, new Map([[conflict, 'new line']])), 'top\r\nnew line\r\nmiddle\r\nnew');
  assert.equal(reconcile(ours, ancestor, 'top\r\nbase\r\nmiddle\r\nnew').join(''), 'top\r\nours\r\nmiddle\r\nnew');
});

test('add/add, edit/delete, empty files and oversized diff regions are explicit', () => {
  for (const [ours, ancestor, theirs] of [['one', null, 'two'], ['new', 'old', null], [null, 'old', ''],
    ['a\n'.repeat(1000), 'b\n'.repeat(1000), 'c\n'.repeat(1000)]] as const) {
    const file = { path: 'a.ts', ours, ancestor, theirs, parts: reconcile(ours, ancestor, theirs) };
    const part = file.parts[0] as Conflict;
    assert.equal(assembled(file, new Map()), undefined);
    assert.equal(assembled(file, new Map([[part, theirs]])), theirs);
    assert.equal(assembled(file, new Map([[part, ours]])), ours);
  }
  assert.deepEqual(reconcile('before', 'before', null), []);
  assert.deepEqual(reconcile('before', 'before', ''), ['']);
});

test('project match navigation wraps in either direction and rejects stale review positions', () => {
  assert.equal(stepResult(0, -1, false), undefined);
  assert.equal(stepResult(1, 0, true), 0);
  assert.equal(stepResult(3, -1, true), 2);
  assert.equal(stepResult(3, -1, false), 0);
  assert.equal(stepResult(3, 0, true), 2);
  assert.equal(stepResult(3, 2, false), 0);
  assert.equal(stepResult(3, 1, true), 0);
  const files = [{ id: 'a', name: 'same.py' }, { id: 'b', name: 'same.py' }];
  const rows = [0, 1].map(index => ({ hit: { index, from: 4, to: 4 } }));
  const keys = resultKeys(files, rows);
  assert.notEqual(keys[0], keys[1]);
  assert.equal(sameResults(keys, resultKeys(files, rows)), true);
  assert.equal(sameResults(keys, resultKeys(files.slice().reverse(), rows)), false);
  assert.equal(sameResults(keys, keys.slice(1)), false);
  rows[1]!.hit.to++;
  assert.equal(sameResults(keys, resultKeys(files, rows)), false);
});

test('project search keeps document order and cap as the active tab changes', () => {
  const files = ['a', 'b', 'c'].map(id => ({ id, name: id + '.py', source: id === 'c' ? 'x'.repeat(hitLimit) : 'x' }));
  for (const active of ['a', 'b', 'c']) {
    const scope = searchScope(files, {}, [], active)!;
    const report = scope.restore(findSources(scope.sources, { query: 'x', word: false, exact: true }));
    assert.equal(report.truncated, true);
    assert.deepEqual(report.hits.slice(0, 3).map(hit => hit.index), [0, 1, 2]);
    assert.deepEqual(searchScope(files, { scope: 'current' }, [], active)?.sources.map(f => f.id), [active]);
  }
  assert.deepEqual(searchScope(files, { scope: 'open' }, ['a'], 'c')?.sources.map(f => f.id), ['a', 'c']);
});

test('saved searches restore all options while filter-only presets preserve the active query', () => {
  const options = { query: 'old(\\d+)', exact: true, regex: true, word: false,
    scope: 'open' as const, include: 'src/**/*.py', exclude: 'src/test/' };
  const draft = { ...options, replacement: 'private replacement', hits: ['private match'], source: 'private buffer' };
  const preset = makePreset('  Őrs  ', draft, false);
  assert.equal(preset.name, 'Őrs');
  assert.equal(JSON.stringify(preset).includes('private'), false);
  const filters = makePreset('Python', draft, true);
  assert.equal(JSON.stringify(filters).includes('old'), false);
  const saved = readPresets(JSON.stringify([preset, filters]))!;
  const active = { query: 'new', exact: false, word: true, regex: false, exclude: 'vendor/' };
  assert.deepEqual(recallPreset(saved.entries[0]!, active), options);
  assert.deepEqual(recallPreset(saved.entries[1]!, active), { ...active, ...filters.filters });
  const defaults = makePreset('All', { query: 'all', exact: false, word: false }, false);
  assert.deepEqual(recallPreset(defaults, options), { query: 'all', exact: false, word: false,
    regex: false, scope: 'project', include: '', exclude: '' });
});

test('saved searches validate lengths, normalized names, scopes and stored flags before use', () => {
  const entry = makePreset('Őrs', { query: 'old', exact: false, word: true }, false);
  assert.deepEqual(readPresets(null)?.entries, []);
  for (const raw of ['{', '{}', ' '.repeat(65537), '[null]']) assert.equal(readPresets(raw), undefined);
  for (const bad of [{ name: '  ' }, { name: 'n'.repeat(65) }, { filters: { ...entry.filters, scope: 'any' } },
    { filters: { ...entry.filters, exclude: 'a//b' } }, { find: { ...entry.find, exact: 1 } },
    { find: { ...entry.find, query: 'x'.repeat(257) } }, { find: { ...entry.find, regex: 'true' } }]) {
    assert.equal(readPresets(JSON.stringify([{ ...entry, ...bad }])), undefined);
  }
  assert.equal(readPresets(JSON.stringify([entry, { ...entry, name: 'őrs'.normalize('NFD') }])), undefined);
  const many = Array.from({ length: presetLimit }, (_, i) => ({ ...entry, name: String(i) }));
  assert.equal(readPresets(JSON.stringify(many))?.entries.length, presetLimit);
  assert.equal(readPresets(JSON.stringify([...many, entry])), undefined);
});

test('project search combines open buffers and Unicode path filters with exclusion precedence', () => {
  const files = ['main.py', 'src/main.py', 'src/lib/Őrs.py', 'src/lib/test_a.py', 'src/lib/Őrs.R', 'vendor/main.py']
    .map((name, i) => ({ id: String(i), name }));
  const ids = (options: SearchScope) => searchScope(files, options, ['2', '4'])?.sources.map(file => file.id);
  assert.deepEqual(ids({}), ['0', '1', '2', '3', '4', '5']);
  assert.deepEqual(ids({ scope: 'open' }), ['0', '2', '4']);
  assert.deepEqual(ids({ scope: 'current', include: '*.py' }), ['0']);
  assert.deepEqual(ids({ scope: 'current', exclude: 'main.py' }), []);
  assert.deepEqual(ids({ scope: 'open', include: 'src/**/*.py, *.R', exclude: '*.R' }), ['2']);
  assert.deepEqual(ids({ include: 'src/*.py' }), ['1']);
  assert.deepEqual(ids({ include: 'src/**/*.py', exclude: '**/test_?.py' }), ['1', '2']);
  assert.deepEqual(ids({ include: 'main.py', exclude: 'vendor/' }), ['0', '1']);
  assert.deepEqual(ids({ include: 'Őrs.*'.normalize('NFD') }), ['2', '4']);
  assert.deepEqual(ids({ include: '?rs.r' }), []);
  assert.deepEqual(ids({ include: 'src/**/lib/**/?rs.R' }), ['4']);
});

test('project search rejects ambiguous masks and treats regex metacharacters literally in paths', () => {
  const files = [{ id: 'a', name: 'plot[1]+(A).py' }, { id: 'b', name: 'plot1A.py' }];
  for (const mask of ['src//*.py', 'a**b', 'a,', '../lib', '/root', 'a'.repeat(257), 'a\\b']) {
    assert.equal(searchScope(files, { include: mask }, []), undefined);
    assert.equal(searchScope(files, { exclude: mask }, []), undefined);
  }
  assert.deepEqual(searchScope(files, { include: 'plot[1]+(A).*' }, [])?.sources, [files[0]]);
  assert.deepEqual(searchScope(files, { include: '*a'.repeat(100) + 'b' }, [])?.sources, []);
});

test('filter before the hit limit and restore original project positions for literal and regex replacements', async () => {
  const { matchPattern, substitution } = await import('../src/model/projectRegex.ts');
  const files = [
    { id: 'a', name: 'vendor/main.py', source: 'old1 '.repeat(hitLimit + 1) },
    { id: 'b', name: 'src/main.py', source: '😀old2' },
    { id: 'c', name: 'tests/main.py', source: 'old3' },
    { id: 'd', name: 'src/sub/main.py', source: 'old4' },
  ];
  const options = { query: 'old', exact: true, word: false };
  const scope = searchScope(files, { include: 'src/**/*.py' }, [])!;
  const report = scope.restore(findSources(scope.sources, options));
  assert.equal(report.truncated, false);
  assert.deepEqual(report.hits, [{ index: 1, from: 2, to: 5 }, { index: 3, from: 0, to: 3 }]);
  assert.deepEqual(previewChanges(files, report.hits.slice(1), 'new'), [{ id: 'd', before: 'old4', after: 'new4' }]);
  const regex = matchPattern({ sources: scope.sources.map(file => file.source), options: { ...options, query: 'old([0-9])' } });
  if (typeof regex === 'string') assert.fail(regex);
  const hits = scope.restore(regex).hits;
  assert.deepEqual(previewChanges(files, hits, hit => substitution(files[hit.index]!.source, hit, 'new_$1')!), [
    { id: 'b', before: '😀old2', after: '😀new_2' }, { id: 'd', before: 'old4', after: 'new_4' },
  ]);
  const all = searchScope(files, {}, [])!;
  assert.equal(all.restore(findSources(all.sources, options)).truncated, true);
});

test('source search preserves Unicode offsets and literal syntax and refuses unsafe replacement ranges', () => {
  const files = [{ id: 'a', source: '😀Őrs Őrség őrs _őrs $őrs a.b a+b' }];
  const find = (query: string, word = false) => findSources(files, { query, word, exact: false }).hits;
  assert.deepEqual(find('Őrs', true), [{ index: 0, from: 2, to: 5 }, { index: 0, from: 12, to: 15 }]);
  assert.equal(find('a.b').length, 1);
  assert.equal(find('a+b').length, 1);
  assert.equal(previewChanges(files, find('a.b'), '$&')![0]!.after, '😀Őrs Őrség őrs _őrs $őrs $& a+b');
  assert.equal(previewChanges(files, find('Őrs', true).reverse(), ''), undefined);
  const hits = findSources([{ id: 'b', source: 'x'.repeat(hitLimit + 1) }], { query: 'x', word: false, exact: true });
  assert.equal(hits.truncated, true);
  assert.equal(hits.hits.length, hitLimit);
});

test('batch replacement validates every source before dispatch and keeps output and hidden metadata intact', () => {
  const block = (id: string, language: string) => schema.node('codeBlock',
    { omiBlockId: id, language, omiHideFromPublication: true, omiSourceName: id + '.py' }, schema.text('old'));
  const doc = schema.node('doc', null, [block('a', 'python'), block('out', 'output'), block('b', 'python')]);
  const state = EditorState.create({ doc, selection: TextSelection.create(doc, 1), plugins: [history()] });
  const a = { id: 'a', before: 'old', after: 'updated' }, b = { id: 'b', before: 'old', after: '' };
  for (const invalid of [a, { ...b, before: 'stale' }, { ...b, id: 'out' }, { ...b, after: '\0' }]) {
    assert.equal(codeTransaction(state, { kind: 'replaceSources', changes: [a, invalid] }), null);
  }
  const next = state.apply(codeTransaction(state, { kind: 'replaceSources', changes: [a, b] })!);
  assert.equal(next.doc.child(0).textContent, 'updated');
  assert.equal(next.doc.child(0).attrs.omiHideFromPublication, true);
  assert.equal(next.doc.child(1).eq(doc.child(1)), true);
  assert.equal(next.doc.child(2).textContent, '');
  assert.equal(next.doc.child(2).attrs.omiSourceName, 'b.py');
  assert.equal(undo(next, tr => assert.ok(next.apply(tr).doc.eq(doc))), true);
});

test('tab transactions preserve source identities, reject duplicate paths and cannot replace output blocks', () => {
  const block = (id: string, language = 'javascript') => schema.node('codeBlock',
    { omiBlockId: id, language, omiHideFromPublication: true, omiSourceName: id + '.js' }, schema.text('old'));
  const doc = schema.node('doc', null, [block('one'), block('out', 'output'), block('two')]);
  const state = EditorState.create({ doc, selection: TextSelection.create(doc, 1), plugins: [history()] });
  const a = { id: 'one', name: 'lib/one.ts', source: 'export const x = 1;', language: 'typescript' as const };
  const b = { id: 'two', name: 'main.ts', source: 'import "./lib/one";', language: 'typescript' as const };
  for (const invalid of [a, { ...b, name: a.name }, { ...b, name: '../x.ts' }, { ...b, id: 'out' }, { ...b, source: '\0' }]) {
    assert.equal(codeTransaction(state, { kind: 'tabs', files: [a, invalid] }), null);
  }
  const next = state.apply(codeTransaction(state, { kind: 'tabs', files: [b, a] })!);
  assert.equal(next.doc.child(0).attrs.omiBlockId, 'one');
  assert.equal(next.doc.child(0).attrs.omiSourceName, a.name);
  assert.equal(next.doc.child(0).attrs.language, 'typescript');
  assert.equal(next.doc.child(0).attrs.omiHideFromPublication, true);
  assert.equal(next.doc.child(1).eq(doc.child(1)), true);
  assert.equal(next.doc.child(2).textContent, b.source);
  assert.equal(undo(next, tr => assert.ok(next.apply(tr).doc.eq(doc))), true);
});

test('project regex preserves Unicode offsets, captures, optional groups and zero-width insertions', async () => {
  const { matchPattern, readPattern, substitution } = await import('../src/model/projectRegex.ts');
  const sources = ['😀Őrs_42\nŐrs', 'őrs_2'];
  const files = sources.map((source, i) => ({ id: String(i), source }));
  const search = (query: string) => matchPattern({ sources, options: { query, exact: false, word: false } });
  assert.equal(search('['), 'invalid');
  assert.equal(search('()'.repeat(33)), 'invalid');
  const report = search('(?<k>őrs)(?:_(\\d+))?');
  assert.ok(typeof report !== 'string');
  assert.deepEqual(readPattern(structuredClone(report), sources), report);
  assert.deepEqual(report.hits.map(h => h.from), [2, 9, 0]);
  const first = report.hits[0]!;
  assert.equal(substitution(sources[0]!, first, '$$:$&:$1:$<k>:$2'), '$:Őrs_42:Őrs:Őrs:42');
  assert.equal(substitution(sources[0]!, first, '$<unknown>'), undefined);
  assert.equal(substitution(sources[0]!, first, '$1'.repeat(400)), undefined);
  assert.equal(substitution(sources[0]!, report.hits[1]!, '$2!'), '!');
  assert.equal(readPattern({ ...report, hits: [{ ...first, to: 42 }] }, sources), undefined);
  const lines = search('^');
  assert.ok(typeof lines !== 'string');
  assert.deepEqual(previewChanges(files, lines.hits, '# ')?.map(c => c.after), ['# 😀Őrs_42\n# Őrs', '# őrs_2']);
  const many = matchPattern({ sources: ['a'.repeat(400)], options: { query: '(?=a)', word: false, exact: true } });
  assert.ok(typeof many !== 'string' && many.truncated && many.hits.length === hitLimit);
});

test('quick commands use complete identifiers and reject duplicate or oversized templates', async () => {
  const { expansion, validTemplates, builtins } = await import('../src/components/code/snippets.ts');
  const t = { command: 'ár', body: 'print(#{1:érték})' };
  const valid = (values: unknown) => validTemplates(values, 'python');
  assert.ok(valid([t]));
  assert.equal(expansion('  ár', [t]), t);
  assert.equal(expansion('vár', [t]), undefined);
  assert.equal(expansion('fn', builtins('python'))?.command, 'fn');
  for (const bad of [[t, t], [{ ...t, command: 'fn' }], [{ ...t, command: 'not valid' }], [null],
    [{ ...t, body: '#{1}'.repeat(33) }], [{ ...t, body: 'x'.repeat(4097) }]]) assert.equal(valid(bad), false);
});

test('linked Python outputs depend on the lock and active package, not the unused version', () => {
  const entry: SourceUnit = { id: 'm', name: 'main.py', language: 'python', source: 'from stats import n\nprint(n)' };
  const lock: SourceUnit = { id: 'l', name: 'omi.lock.json', language: 'json', source: '{"python":{"stats":"1.0.0"}}' };
  const active: SourceUnit = { id: 'a', name: 'vendor/python/stats/1.0.0/stats.py', language: 'python', source: 'n=1' };
  const other: SourceUnit = { ...active, id: 'b', name: 'vendor/python/stats/2.0.0/stats.py', source: 'n=2' };
  const saved = [entry, lock, active, other];
  const inputs = ['omi.lock.json', 'stats.py'];
  const data: OmiChartBlockData = { kind: 'chart', chartType: 'line', showGrid: false, cells: [['X', 'N'], ['A', '1']],
    sourceCodeBlockId: entry.id, sourceCodeInputs: inputs,
    sourceCodeDigest: runDigest(sourceDigest(entry.language, entry.source), inputs, saved) };
  const status = (files: SourceUnit[]) => previewResultStatus(saved, files, [{ id: 'chart', data, pos: 0, linked: false }])[0]!.after;
  assert.equal(status([entry, lock, active, { ...other, source: 'n=3' }]), 'current');
  assert.equal(status([entry, lock, { ...active, source: 'n=3' }, other]), 'outdated');
  assert.equal(status([entry, { ...lock, source: lock.source.replace('1.0.0', '2.0.0') }, active, other]), 'outdated');
  assert.equal(status([entry, lock, other]), 'outdated');
});

test('editor module paths remain distinct on case-insensitive TypeScript builds', async () => {
  const { readdirSync } = await import('node:fs');
  const files = readdirSync(new URL('../src/components/code/', import.meta.url), { recursive: true });
  const paths = new Map<string, string>();
  for (const file of files.filter(name => /\.tsx?$/.test(name))) {
    const key = file.replace(/\.tsx?$/, '').normalize().toLowerCase();
    assert.equal(paths.get(key), undefined, file + ' conflicts with ' + paths.get(key));
    paths.set(key, file);
  }
});

test('palette matches unordered words, Hungarian accents and shortcut text', async () => {
  const { filterCommands } = await import('../src/components/code/selectionEdits.ts');
  const commands = [{ label: 'Kijelölt sorok növekvő rendezése' }, { label: 'Ugrás a sorra', key: 'Ctrl+Alt+G' }];
  assert.deepEqual(filterCommands(commands, 'RENDEZES kijelolt'), [commands[0]]);
  assert.deepEqual(filterCommands(commands, 'ugrás ALT+g'), [commands[1]]);
  assert.deepEqual(filterCommands(commands, 'missing'), []);
});

test('selection transforms keep boundaries, direction, numeric order and exact duplicate semantics', async () => {
  const { selectionEdit } = await import('../src/components/code/selectionEdits.ts');
  const doc = 'before\nx10\nx2\nx2\nX2\nend';
  const state = CodeState.create({ doc, selection: { anchor: doc.indexOf('end'), head: doc.indexOf('10') } });
  for (const [command, expected] of [['sort', 'x2\nx2\nX2\nx10'], ['reverse', 'x10\nX2\nx2\nx2'], ['unique', 'x10\nx2\nX2']] as const) {
    const change = selectionEdit(state, command, 'en');
    assert.ok(change && change !== 'limit');
    const next = state.update(change).state;
    assert.equal(next.doc.toString(), 'before\n' + expected + '\nend');
    assert.equal(next.selection.main.head, 7);
    assert.equal(next.selection.main.anchor, 7 + expected.length);
  }
  for (const source of ['ő'.repeat(131073), 'a\n'.repeat(10001)]) {
    const selected = CodeState.create({ doc: source, selection: { anchor: 0, head: source.length } });
    assert.equal(selectionEdit(selected, 'sort', 'hu'), 'limit');
  }
  assert.equal(selectionEdit(CodeState.create({ doc }), 'unique', 'hu'), undefined);
});

test('multi-range case editing preserves each selection across Unicode length changes', async () => {
  const { selectionEdit } = await import('../src/components/code/selectionEdits.ts');
  const state = CodeState.create({ doc: 'ß őz', extensions: [CodeState.allowMultipleSelections.of(true)],
    selection: EditorSelection.create([EditorSelection.range(0, 1), EditorSelection.range(4, 2)], 1) });
  const change = selectionEdit(state, 'upper', 'hu');
  assert.ok(change && change !== 'limit');
  const next = state.update(change).state;
  assert.equal(next.doc.toString(), 'SS ŐZ');
  assert.deepEqual(next.selection.ranges.map(r => [r.anchor, r.head]), [[0, 2], [5, 3]]);
  assert.equal(next.selection.mainIndex, 1);
  assert.equal(selectionEdit(state, 'sort', 'hu'), undefined);
});

test('dataset conversion keeps quoted cells, validates JSON and rejects invalid paths', async () => {
  const { projectData } = await import('../src/components/code/projectData.ts');
  assert.deepEqual(projectData('stats.csv', 'x;y\n"a;b";042', ';'), { name: 'data/stats.csv.json', source: '[["x","y"],["a;b","042"]]' });
  assert.equal(projectData('omi.params.json', '{"n":42}').name, 'omi.params.json');
  assert.throws(() => projectData('file.json', '{'));
  assert.throws(() => projectData('../file.json', '{}'));
  assert.throws(() => projectData('huge.csv', 'x\n'.repeat(10001)));
});

test('notebook markers ignore quoted code, preserve line offsets and bound the cell count', async () => {
  const { cells } = await import('../src/components/code/cells.ts');
  assert.deepEqual(cells('# %% A\nx="""\n# %% ignored\n"""\n# %% B\npass', 'python')?.map(c => [c.label, c.line]), [['A', 1], ['B', 5]]);
  assert.equal(cells('const x = `\n// %%\n`;\n// %% B', 'typescript')?.length, 2);
  assert.equal(cells('-- %%\nselect 1;\n'.repeat(51), 'sql'), undefined);
});

test('result metadata resolves locked packages and captures only used project parameters', async () => {
  const { runRecord, validRun } = await import('../src/model/runRecord.ts');
  const params = '{"inc":2}';
  const record = runRecord('python', 'main.py', '1'.repeat(64), ['stats/calc.py', 'omi.params.json'], [
    { name: 'omi.lock.json', language: 'json', source: '{"python":{"stats":"1.0.0"}}' },
    { name: 'vendor/python/stats/1.0.0/stats/calc.py', language: 'python', source: 'n=40' },
    { name: 'omi.params.json', language: 'json', source: params },
    { name: 'other.json', language: 'json', source: '{}' },
  ]);
  assert.equal(validRun(record), true);
  assert.deepEqual(record.packages, ['stats@1.0.0']);
  assert.equal(record.parameters, params);
  assert.equal(record.inputs.length, 2);
  assert.equal(validRun({ ...record, digest: 'bad' }), false);
});

test('partial commits preserve individual additions, replacements, deletions and trailing newlines', async () => {
  const { lineChanges, stagedText } = await import('../src/integrations/github/lineChanges.ts');
  for (const [remote, local] of [['a\nb\nc\n', 'A\nb\nC'], ['x\ny', 'x\nz\nw\ny'], ['a\nb\nc', 'c'], ['', 'a\nb\n'], ['a', '']] as const) {
    const changes = lineChanges(remote, local)!;
    assert.equal(stagedText(remote, changes, new Set()), local);
    assert.equal(stagedText(remote, changes, new Set(changes.keys())), remote);
  }
  assert.equal(stagedText('a\nb\nc', lineChanges('a\nb\nc', 'a\nv\nw\nb\nc')!, new Set([0])), 'a\nw\nb\nc');
  assert.equal(lineChanges('x\n'.repeat(1000), 'y\n'.repeat(1000)), undefined);
});

test('function plots use mathematical precedence, real domains and gaps for poles between samples', () => {
  const plot = (...expressions: string[]) => samplePlot({ expressions, xMin: -2, xMax: 2 })!.cells;
  const cells = plot('-x^2', '2^-2', '2**3^2', 'sin(pi/2)+log10(1e2)');
  assert.deepEqual(cells[1], ['-2', '-4', '0.25', '512', '3']);
  assert.deepEqual(cells[401], ['2', '-4', '0.25', '512', '3']);
  const gaps = plot('sqrt(x)', '1/x', '1/(x-0.123)', '100*x');
  assert.equal(gaps[1]![1], '');
  assert.equal(gaps[201]![1], '0');
  assert.equal(gaps[201]![2], '');
  assert.equal(gaps[214]![3], '');
  assert.equal(gaps.filter(row => row[4] === '').length, 0);
  assert.equal(plot('1/(1/x)')[201]![1], '');
  assert.ok(plot('tan(x)').some(row => row[1] === ''));
});

test('function plots reject untrusted code, out-of-range specifications and inconsistent samples', () => {
  const base = { expressions: ['x'], xMin: -5, xMax: 5 };
  for (const expression of ['x;alert(1)', 'x.constructor', 'sin(x', 'sin', '1 2', 'x+', 'x[1]', '1/0',
    'sqrt(-1)', '1e999', 'unknown(x)', 'Math.sin(x)', '-'.repeat(100) + 'x', 'x'.repeat(129)]) {
    assert.equal(samplePlot({ ...base, expressions: [expression] }), undefined, expression);
  }
  for (const overrides of [{ xMax: -5 }, { xMin: -Infinity }, { yMin: 6, yMax: 7 }, { xMin: '1' }, { yMin: -1 }, { yMin: 1, yMax: 1 },
    { expressions: [] }, { expressions: Array(5).fill('x') }, { xLabel: {} }]) assert.equal(samplePlot({ ...base, ...overrides }), undefined);
  const { cells, functionPlot } = samplePlot({ ...base, sourceCodeBlockId: 'forged' })!;
  assert.deepEqual(functionPlot, base);
  assert.ok(validPlotCells(base, cells));
  assert.equal(validPlotCells(base, cells.slice(0, -1)), false);
  cells[20]![0] = 'NaN';
  assert.equal(validPlotCells(base, cells), false);
});

test('linked plots refresh and restore ranges and equations together with samples while keeping manuscript style', () => {
  function chart(expression: string, limit: number) {
    const data = readDataOutput(JSON.stringify({ kind: 'plot', expressions: [expression], xMin: -limit, xMax: limit,
      sourceCodeBlockId: 'forged', stylePreset: 'color' }), 'python')!;
    assert.equal(chartResult(data, true, 'bar'), undefined);
    return chartResult(data, true, 'line')!;
  }
  const first = { ...chart('1/x', 2), sourceCodeBlockId: 'real', stylePreset: 'monochrome' as const, caption: 'Original' };
  const incoming = chart('x^2', 4);
  assert.equal(incoming.sourceCodeBlockId, undefined);
  assert.equal(refreshVisualData(first, { ...incoming, functionPlot: undefined }), undefined);
  const next = recordResult(first, refreshVisualData(first, incoming)!, 'Editor');
  assert.equal(next.kind, 'chart');
  assert.deepEqual(next.functionPlot, incoming.functionPlot);
  assert.equal(next.stylePreset, 'monochrome');
  const restored = restoredResult(next, 0, 'Editor')!;
  assert.equal(restored.kind, 'chart');
  assert.deepEqual(restored.functionPlot, first.functionPlot);
  assert.deepEqual(restored.cells, first.cells);
  assert.equal(restored.caption, 'Original');
});

test('multiline project search pages keep literal and regex offsets, captures and preset line breaks', async () => {
  const { matchPattern, substitution } = await import('../src/model/projectRegex.ts');
  const files = [{ id: 'one', source: 'a\nb\n'.repeat(hitLimit) }, { id: 'two', source: 'a\nb' }];
  const options = { query: 'a\nb', exact: true, word: false };
  assert.equal(findSources(files, options).truncated, true);
  const second = findSources(files, options, 1);
  assert.deepEqual(second, { hits: [{ index: 1, from: 0, to: 3 }], truncated: false });
  assert.deepEqual(previewChanges(files, second.hits, 'c\nd'), [{ id: 'two', before: 'a\nb', after: 'c\nd' }]);
  assert.equal(readPresets(JSON.stringify([makePreset('test', options, false)]))?.entries[0]?.find?.query, options.query);
  const found = matchPattern({ sources: files.map(f => f.source), page: 1, options: { ...options, query: '(a)\n(b)' } });
  assert.ok(typeof found !== 'string');
  assert.equal(found.hits.length, 1);
  assert.equal(substitution(files[1]!.source, found.hits[0]!, '$2\n$1'), 'b\na');
  const zero = matchPattern({ sources: ['😀'.repeat(hitLimit + 1)], page: 1, options: { ...options, query: '(?=😀)' } });
  assert.ok(typeof zero !== 'string');
  assert.equal(zero.hits[0]?.from, hitLimit * 2);
});

test('GitHub branch distance and line history use fixed commits and reject inconsistent ranges', async t => {
  const file = { name: 'stats.R', size: 12, sha: 'b'.repeat(40), executable: false };
  const listing = { ...ghListing, files: [file] };
  const other = 'c'.repeat(40);
  const commit = { oid: other, author: { name: 'Editor' }, authoredDate: '2026-01-01T00:00:00Z', messageHeadline: 'Edit' };
  const range = { startingLine: 1, endingLine: 2, commit };
  const fetch = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url.endsWith('/graphql')) {
      const body = JSON.parse(String(init.body));
      assert.deepEqual(body.variables, { owner: 'team', name: 'code', head: listing.head, path: 'research/stats.R' });
      assert.match(body.query, /^query StudioLineHistory/);
      return Response.json({ data: { repository: { object: { oid: listing.head, blame: { ranges: [range] } } } } });
    }
    assert.equal(init.method, 'GET');
    if (url.endsWith('/git/ref/heads/topic/a')) return Response.json({
      ref: 'refs/heads/topic/a', node_id: 'other', object: { type: 'commit', sha: other },
    });
    assert.ok(url.endsWith('/compare/' + other + '...' + listing.head + '?per_page=1'));
    return Response.json({ base_commit: { sha: other }, ahead_by: 3, behind_by: 1 });
  });
  const api = github('example_12345', new AbortController().signal);
  await assert.rejects(github('', new AbortController().signal).lineHistory(listing, file, 2), { code: 'denied' });
  await assert.rejects(api.lineHistory(listing, file, 5001), { code: 'limit' });
  assert.equal(fetch.mock.callCount(), 0);
  const comparison = await api.branchDistance(listing, 'topic/a');
  assert.deepEqual([comparison.ahead, comparison.behind], [3, 1]);
  const rows = await api.lineHistory(listing, file, 2);
  assert.equal(rows[0]?.author, 'Editor');
  assert.equal(rows[0]?.url, 'https://github.com/team/code/commit/' + other);
  range.startingLine = 2;
  await assert.rejects(api.lineHistory(listing, file, 2), { code: 'invalid' });
  range.startingLine = 1;
  await assert.rejects(api.lineHistory(listing, file, 3), { code: 'invalid' });
});

test('LaTeX keeps notes and block IDs through a reversible edit and rejects concurrent changes', () => {
  const state = paragraphState();
  const base = projectLatex(state.doc);
  assert.deepEqual(planLatex(base, base.source).changes, []);
  const source = base.source.replace('Body', 'Tű \\& tükör');
  const plan = planLatex(base, source);
  const tr = latexTransaction(state, base, plan)!;
  const edited = state.apply(tr);
  assert.equal(edited.doc.firstChild?.textContent, 'Tű & tükör');
  assert.equal(edited.doc.firstChild?.attrs.omiBlockId, 'original');
  assert.equal(edited.doc.firstChild?.lastChild, state.doc.firstChild?.lastChild);
  assert.equal(latexTransaction(edited, base, plan), undefined);
  assert.ok(undo(edited, change => assert.ok(edited.apply(change).doc.eq(state.doc))));
  for (const invalid of [source.replace('OMIkeep', 'discard'), source.replace('OMI:1', 'OMI:2'),
    source.replace('tükör', '\\custom{xyz}'), source.replace('article', 'book')]) {
    assert.throws(() => planLatex(base, invalid), LatexError);
  }
});

test('LaTeX appends paragraphs and equations without flattening visual blocks', () => {
  const picture = schema.node(OMI_VISUAL_NODE, { omiBlockId: 'v', omiVisual: { kind: 'image', data: 'keep' } });
  const doc = schema.node('doc', null, [picture]);
  const base = projectLatex(doc);
  assert.throws(() => appendLatex(base, 'line\n\n'.repeat(10000)), LatexError);
  const src = appendLatex(base, '\\documentclass{article}\n\\begin{document}\nNew\n\n\\[x^2\\]\n\\end{document}');
  const plan = planLatex(base, src);
  assert.equal(plan.visual, true);
  const updated = latexTransaction(EditorState.create({ doc }), base, plan)!.doc;
  assert.equal(updated.firstChild, picture);
  assert.equal(updated.child(1).textContent, 'New');
  assert.equal(updated.child(2).attrs.omiVisual.source, 'x^2');
  const next = projectLatex(updated);
  const eq = planLatex(next, next.source.replace('x^2', 'x^3'));
  assert.equal(eq.changes[0]!.nodes[0]!.attrs.omiBlockId, updated.child(2).attrs.omiBlockId);
  assert.throws(() => planLatex(next, next.source.replace('x^2', '\\badcommand')), LatexError);
  assert.throws(() => planLatex(next, next.source.replace('preserved', 'changed')), LatexError);
});

test('LaTeX projects start with an editable main.tex and a literal title', () => {
  const draft = createBlankManuscript({ kind: 'project', title: 'A & B #1', locale: 'hu', project: { language: 'latex' } });
  const doc = schema.nodeFromJSON(buildContinuousManuscriptDocument(draft.sections));
  const file = doc.lastChild!;
  assert.equal(file.attrs.omiSourceName, 'main.tex');
  assert.equal(file.attrs.language, 'latex');
  assert.ok(file.textContent.includes('\\title{A \\& B \\#1}'));
  assert.ok(file.textContent.endsWith('\\end{document}'));
});

test('LaTeX source restoration survives native serialization and patches only changed ranges', async () => {
  const { importSource, updateSource } = await import('../src/editor/latexSource.ts');
  const native = new Schema({ nodes: {
    ...schema.spec.nodes.toObject(),
    heading: { group: 'block', content: 'inline*', attrs: { ...attrs, level: { default: 1 } } },
    codeBlock: { ...schema.spec.nodes.get('codeBlock'), attrs: {
      ...schema.spec.nodes.get('codeBlock')!.attrs, omiLatexAssets: { default: null }, omiLatexRecords: { default: null }, omiLatexMap: { default: null },
    } },
  }, marks: { italic: {}, omiUnderline: { attrs: { variant: { default: null } } } } });
  const doc = native.node('doc', null, [native.node('paragraph', { omiBlockId: 'original' }, native.text('Keep me'))]);
  const source = '\uFEFF% original\r\n\\documentclass{book}\r\n\\newcommand{\\my}[1]{#1}\r\n\\begin{document}\r\n' +
    '\\section{Results}\r\n% comment\r\n\\emph{Hello}  \r\n\r\n\\my{Recognized}\r\n\r\n\\other{Unknown}\r\n\r\n  Before  \r\n' +
    '\r\n\\[x^2\\]\r\n\\end{document}\r\n% tail';
  const base = projectLatex(doc);
  const review = importSource(base, source);
  assert.equal(review.protectedCount, 1);
  assert.equal(review.nodes.length, 5);
  assert.equal(review.nodes[2]!.textContent, 'Recognized');
  const state = EditorState.create({ doc, plugins: [history()] });
  const after = state.apply(latexTransaction(state, base, review.plan)!);
  assert.ok(undo(after, tr => assert.ok(after.apply(tr).doc.eq(doc))));
  const outline = projectContinuousManuscriptDocument(after.doc.toJSON(), []);
  const reopened = native.nodeFromJSON(buildContinuousManuscriptDocument(outline));
  const projection = projectLatex(reopened);
  const i = reopened.childCount - 1;
  assert.equal(updateSource(projection, i), source);
  assert.ok(!projection.source.includes('\\my'));
  const manuscript = createTestManuscript();
  manuscript.sections = outline;
  assert.ok(!JSON.stringify(publicPublicationManuscript(manuscript).sections).includes('Unknown'));
  const snapshot = extractManuscriptState(manuscript);
  const pkg = await buildOmiContainer({ ...snapshot, ...createInitialVersioningEnvelope(snapshot,
    { summary: 'Imported source', timestamp: snapshot.updatedAt, completeness: 'complete' }) });
  assert.ok(pkg.validForExport, JSON.stringify(pkg.diagnostics));
  const parsed = await inspectOmiContainer(pkg.bytes);
  assert.ok(parsed.validForImport, JSON.stringify(parsed.diagnostics));
  const persistent = native.nodeFromJSON(buildContinuousManuscriptDocument(parsed.manuscript!.sections));
  assert.equal(updateSource(projectLatex(persistent), i), source);
  const plan = planLatex(projection, projection.source.replace('Before', '\\underline{After}'));
  const updated = latexTransaction(EditorState.create({ doc: reopened }), projection, plan)!.doc;
  assert.equal(updateSource(projectLatex(updated), i), source.replace('Before', '\\underline{After}'));
  const changed = EditorState.create({ doc: updated }).tr.insertText('!', updated.content.size - 1).doc;
  assert.throws(() => updateSource(projectLatex(changed), i), LatexError);
  const split = EditorState.create({ doc: updated }).tr.insert(updated.content.size - updated.lastChild!.nodeSize, native.node('paragraph')).doc;
  assert.throws(() => updateSource(projectLatex(split), i + 1), LatexError);
});

test('LaTeX archive restores the entire validated native container and distinguishes source edits from damage', async () => {
  const { unpackLatex, packLatex } = await import('../src/services/latexArchive.ts');
  const { readLocalManuscriptBytes } = await import('../src/services/localManuscriptImport.ts');
  const state = extractManuscriptState(createTestManuscript());
  state.annotations.push({ id: 'hidden', type: 'comment', targetBlockId: state.sections[0]!.blocks[0]!.id,
    renderingHint: 'hidden', body: 'Editorial note' });
  const manuscript = { ...state, ...createInitialVersioningEnvelope(state,
    { summary: 'Full LaTeX archive', timestamp: state.updatedAt, completeness: 'complete' }) };
  const zip = await buildOmiContainer(manuscript);
  assert.ok(zip.validForExport);
  const base = projectLatex(paragraphState().doc);
  const text = await (await packLatex(base.source, zip.bytes)).text();
  const encode = (s: string) => new TextEncoder().encode(s);
  const restored = await unpackLatex(encode(text.replaceAll('\n', '\r\n')));
  assert.equal(restored.edited, false);
  assert.deepEqual(restored.bytes, zip.bytes);
  const opened = await readLocalManuscriptBytes(encode(text));
  assert.equal(opened.isContainer, true);
  assert.deepEqual(opened.manuscript.annotations, manuscript.annotations);
  assert.deepEqual(opened.manuscript.sections, manuscript.sections);
  assert.deepEqual(opened.manuscript.revisionHistory, JSON.parse(JSON.stringify(manuscript.revisionHistory)));
  const changed = encode(text.replace('Body', 'Changed'));
  assert.ok((await unpackLatex(changed)).edited);
  await assert.rejects(readLocalManuscriptBytes(changed), /has edits/);
  await assert.rejects(unpackLatex(encode(text.slice(0, -2))));
  await assert.rejects(unpackLatex(encode(text.replace('%UEsD', '%UEsE'))));
});

test('LaTeX edits preserve data styles, source IDs, note anchors and image payloads', () => {
  const native = new Schema({ nodes: { ...schema.spec.nodes.toObject(),
    bulletList: { group: 'block', content: 'listItem+' },
    listItem: { content: 'paragraph' },
    omiNote: { group: 'inline', inline: true, atom: true, attrs: { noteId: { default: null } } },
  } });
  const note = native.node('omiNote', { noteId: 'foot' });
  const text = native.node('paragraph', { omiBlockId: 'p' }, [native.text('Body'), note]);
  const list = native.node('bulletList', { omiBlockId: 'list' }, [native.node('listItem', null, [native.node('paragraph', null, native.text('Item'))])]);
  const visual = (data: object) => native.node(OMI_VISUAL_NODE, { omiBlockId: 'data', omiVisual: data });
  const image = visual({ kind: 'image', src: 'original', alt: 'Description', caption: 'Image' });
  const table = visual({ kind: 'table', cells: [['A & B', 'Text']], columnWidths: [30, 70] });
  const code = native.node('codeBlock', { language: 'python', omiSourceName: 'demo.py' }, native.text('a\n\nb'));
  const doc = native.node('doc', null, [text, list, image, table, code]);
  const base = projectLatex(doc, [{ id: 'foot', type: 'note', body: 'Source #1', renderingHint: 'footnote', targetBlockId: 'p' }]);
  assert.match(base.source, /\\footnote\{Source \\#1\}/);
  const source = base.source.replace('Body', 'Body!').replace('Item', 'Entry').replace('Text', 'Cell')
    .replace('Image', 'Figure').replace('a\n\nb', 'a\n\nc');
  const result = latexTransaction(EditorState.create({ doc }), base, planLatex(base, source))!.doc;
  assert.equal(result.firstChild!.lastChild, note);
  assert.equal(result.child(1).textContent, 'Entry');
  assert.equal(result.child(2).attrs.omiVisual.src, 'original');
  assert.equal(result.child(2).attrs.omiVisual.caption, 'Figure');
  assert.deepEqual(result.child(3).attrs.omiVisual.cells, [['A & B', 'Cell']]);
  assert.deepEqual(result.child(3).attrs.omiVisual.columnWidths, [30, 70]);
  assert.equal(result.lastChild!.attrs.omiSourceName, 'demo.py');
  assert.equal(result.lastChild!.textContent, 'a\n\nc');
  assert.throws(() => planLatex(base, source.replace('Source', 'Tampered')), LatexError);
  assert.throws(() => planLatex(base, source.replace('Cell', 'Cell & More')), LatexError);
  assert.throws(() => planLatex(base, base.source.replace(base.blocks[2]!.body, '\\[x\\]')), LatexError);
});

const texSchema = new Schema({ nodes: {
  omiCrossReference: { group: 'inline', inline: true, atom: true, attrs: {
    crossReferenceId: { default: null }, anchorId: { default: null }, label: { default: '[reference]' },
    unresolved: { default: false }, omiLatexMembers: { default: null }, omiLatexCommand: { default: null },
  } },
  omiCitation: { group: 'inline', inline: true, atom: true, attrs: {
    citationId: { default: null }, citationIds: { default: null }, clusterId: { default: null }, anchorId: { default: null },
    label: { default: '[citation]' }, omiLatexCommand: { default: null },
  } },
  omiNote: { group: 'inline', inline: true, atom: true, attrs: {
    noteId: { default: null }, anchorId: { default: null }, label: { default: '?' }, noteType: { default: 'footnote' },
  } },
  ...schema.spec.nodes.toObject(),
  heading: { group: 'block', content: 'inline*', attrs: { ...attrs, level: { default: 1 }, omiSectionNumber: { default: null } } },
  bulletList: { group: 'block', content: 'listItem+', attrs },
  orderedList: { group: 'block', content: 'listItem+', attrs },
  blockquote: { group: 'block', content: 'block+', attrs },
  listItem: { content: 'paragraph block*' },
  codeBlock: { ...schema.spec.nodes.get('codeBlock'), attrs: {
    ...schema.spec.nodes.get('codeBlock')!.attrs, omiLatexAssets: { default: null }, omiLatexRecords: { default: null }, omiLatexMap: { default: null },
  } },
}, marks: { italic: {}, bold: {}, omiSmallCaps: {}, omiInlineMath: { attrs: { index: { default: 0 } } } } });

test('LaTeX footnotes attach rich text to independent anchors and write back without internal tokens', async () => {
  const { importSource, updateSource } = await import('../src/editor/latexSource.ts');
  const doc = texSchema.node('doc', null, [texSchema.node('paragraph', { omiBlockId: 'original' })]);
  const base = projectLatex(doc);
  const original = '% untouched\r\nBody\\footnote{First \\textit{book} \\& \\{A\\}.} text\\footnote{Second}.\r\n';
  const review = importSource(base, original);
  assert.equal(review.protectedCount, 0);
  const notes = review.plan.notes!;
  assert.deepEqual(notes.map(n => n.body), ['First book & {A}.', 'Second']);
  assert.match(notes[0]!.bodyContent!, /"italic"/);
  assert.notEqual(notes[0]!.id, notes[1]!.id);
  const tr = latexTransaction(EditorState.create({ doc }), base, review.plan)!;
  assert.equal(tr.getMeta('omiInsertedNotes'), notes);
  const paragraph = tr.doc.child(1);
  assert.equal(notes[0]!.targetBlockId, paragraph.attrs.omiBlockId);
  assert.equal(notes[1]!.anchorId, paragraph.child(3).attrs.anchorId);
  assert.equal(paragraph.child(1).attrs.noteId, notes[0]!.id);
  assert.doesNotMatch(JSON.stringify(paragraph.toJSON()), /First|Second/);
  const linked = projectLatex(tr.doc, notes);
  assert.equal(updateSource(linked, 2), original);
  assert.throws(() => planLatex(linked, linked.source.replace('First', 'Forged')), LatexError);
  const edited = notes.map(n => ({ ...n, body: n.body.replace('book', 'paper'),
    bodyContent: n.bodyContent!.replace('book', 'paper') }));
  assert.equal(updateSource(projectLatex(tr.doc, edited), 2), original.replace('book', 'paper'));
  const privateNotes = projectLatex(tr.doc, notes.map(n => ({ ...n, visibility: 'editor_only' })));
  assert.doesNotMatch(privateNotes.source, /First|Second/);
  for (const unsafe of [privateNotes, projectLatex(tr.doc), projectLatex(tr.doc, notes.map(n => ({ ...n, anchorId: 'wrong' }))),
    projectLatex(tr.doc, notes.map(n => ({ ...n, noteKind: 'endnote' })))]) {
    assert.throws(() => updateSource(unsafe, 2), LatexError);
  }
});

test('LaTeX fixed numbers and nested footnotes survive reconciliation and an OMI container', async () => {
  const { importSource, updateSource } = await import('../src/editor/latexSource.ts');
  const { reconcileNoteState, buildNoteLabelMap } = await import('../src/model/notes.ts');
  const base = projectLatex(texSchema.node('doc', null, [texSchema.node('paragraph', { omiBlockId: 'original' })]));
  const source = '% Keep\r\nA\\footnote{First} B\\footnote[42]{Outer\\footnote{Inner\\footnote[5]{\\textit{Book}}} after' +
    '\\footnote{Last}} C\\footnote[42]{Repeated}.\r\n\r\nD\\footnote{Next}.\r\n';
  const review = importSource(base, source);
  assert.equal(review.protectedCount, 0);
  assert.deepEqual(review.nodes.flatMap(n => n.content.content.filter(c => !c.isText).map(c => c.attrs.label)), ['1', '42', '42', '4']);
  const notes = review.plan.notes!;
  assert.deepEqual(notes.map(n => n.noteExplicitNumber), [undefined, 42, 42, undefined]);
  assert.match(notes[1]!.bodyContent!, /"italic"/);
  const doc = latexTransaction(EditorState.create({ doc: base.doc }), base, review.plan)!.doc;
  const state = extractManuscriptState(createTestManuscript());
  state.sections = projectContinuousManuscriptDocument(doc.toJSON(), []);
  state.annotations = notes;
  const reconciled = reconcileNoteState(state, { removeOrphanAnnotations: true }).state;
  assert.deepEqual([...buildNoteLabelMap(reconciled).values()], ['1', '42', '42', '4']);
  const pkg = await buildOmiContainer({ ...reconciled, ...createInitialVersioningEnvelope(reconciled,
    { summary: 'Nested notes', timestamp: state.updatedAt, completeness: 'complete' }) });
  assert.ok(pkg.validForExport, JSON.stringify(pkg.diagnostics));
  const parsed = await inspectOmiContainer(pkg.bytes);
  assert.ok(parsed.validForImport, JSON.stringify(parsed.diagnostics));
  const { buildLatexExport } = await import('../src/services/exportLatex.ts');
  const published = buildLatexExport(parsed.manuscript!);
  assert.match(published.text, /\\footnote\[42\]\{Outer\\footnotemark/);
  assert.doesNotMatch(published.text, /OMIkeep|\\item |\\begin\{enumerate\}/);
  assert.ok(!published.semanticLosses.some(loss => loss.code === 'note-role-projected-as-text'));
  const publication = importSource(base, published.text);
  assert.deepEqual(publication.plan.notes?.map(n => [n.noteExplicitNumber, n.bodyContent]),
    notes.map(n => [n.noteExplicitNumber, n.bodyContent]));
  const importedDoc = latexTransaction(EditorState.create({ doc: base.doc }), base, publication.plan)!.doc;
  const numbered = publication.plan.notes!.map((n, i) => i !== 1 ? n : { ...n,
    body: n.body.replace('5.', '33.'), bodyContent: n.bodyContent!.replace('"number":5', '"number":33') });
  const changedText = updateSource(projectLatex(importedDoc, numbered), importedDoc.childCount - 1);
  assert.equal(changedText, published.text.replaceAll('[5]', '[33]'));
  const broken = published.text.replace('\\footnotetext[5]', '\\footnotetext[6]');
  assert.deepEqual(importSource(base, broken).plan.notes?.map(n => n.body), ['Next']);
  const privateCopy = structuredClone(parsed.manuscript!);
  privateCopy.annotations[1]!.visibility = 'editor_only';
  assert.doesNotMatch(buildLatexExport(privateCopy).text, /Outer|Inner|Book|Last/);
  const restored = texSchema.nodeFromJSON(buildContinuousManuscriptDocument(parsed.manuscript!.sections));
  const reopened = parsed.manuscript!.annotations;
  const linked = projectLatex(restored, reopened);
  const index = restored.childCount - 1;
  assert.equal(updateSource(linked, index), source);
  assert.match(linked.source, /\\footnote\[42\]\{Outer\\footnotemark/);
  assert.match(linked.source, /\\footnotetext\[5\]\{\\textit\{Book\}\}/);
  assert.ok(linked.source.includes('\\addtocounter{footnote}{2}'));
  assert.throws(() => planLatex(linked, linked.source.replace('Book', 'Forged')), LatexError);
  const edited = reopened.map((n, i) => i !== 1 ? n : { ...n, noteExplicitNumber: 8,
    body: n.body.replace('Book', 'New & old'), bodyContent: n.bodyContent!.replace('Book', 'New & old') });
  const result = updateSource(projectLatex(restored, edited), index);
  assert.equal(result, source.replace('[42]', '[8]').replace('Book', 'New \\& old'));
  const replay = importSource(base, result);
  assert.deepEqual(replay.plan.notes?.map(n => [n.noteExplicitNumber, n.bodyContent]), edited.map(n => [n.noteExplicitNumber, n.bodyContent]));
  const hiddenState = structuredClone(reconciled);
  hiddenState.annotations[1]!.renderingHint = 'hidden';
  const afterEdit = reconcileNoteState(hiddenState, { removeOrphanAnnotations: true }).state;
  assert.doesNotMatch(projectLatex(restored, afterEdit.annotations).source, /Outer|Inner|Book|Last/);
  const hidden = projectLatex(restored, edited.map((n, i) => i === 1 ? { ...n, visibility: 'editor_only' } : n));
  assert.doesNotMatch(hidden.source, /Outer|Inner|New|Last/);
  assert.throws(() => updateSource(hidden, index), LatexError);
});

test('LaTeX nested notes inserted in linked paragraphs return to their source file', async () => {
  const { importLatexProject, exportLatexProject } = await import('../src/editor/latexSource.ts');
  const base = projectLatex(texSchema.node('doc', null, [texSchema.node('paragraph')]));
  const files = [{ name: 'main.tex', source: '\\begin{document}\n\\input{a}\n\\end{document}' },
    { name: 'a.tex', source: 'Example.\r\n' }];
  const imported = importLatexProject(base, files, 'main.tex');
  const doc = latexTransaction(EditorState.create({ doc: base.doc }), base, imported.plan)!.doc;
  const linked = projectLatex(doc);
  const text = 'Example\\footnote[0]{\\footnote[17]{Only \\textbf{one} \\{1\\}}}\\footnote{Auto}.';
  const plan = planLatex(linked, linked.source.replace('Example.', text));
  assert.deepEqual(plan.notes?.map(n => n.noteExplicitNumber), [0, undefined]);
  const changed = latexTransaction(EditorState.create({ doc }), linked, plan)!.doc;
  const projection = projectLatex(changed, plan.notes);
  const index = changed.childCount - 1;
  assert.deepEqual(exportLatexProject(projection, index, true), files);
  assert.deepEqual(exportLatexProject(projection, index, false), [files[0], { name: 'a.tex', source: text + '\r\n' }]);
  const bad = plan.notes!.map(n => ({ ...n, bodyContent: n.bodyContent!.replace('"number":17', '"number":"x"') }));
  assert.throws(() => exportLatexProject(projectLatex(changed, bad), index, false), LatexError);
});

test('LaTeX pairs remote marks by literal value and restores inline text sites and exact file boundaries', async () => {
  const { importLatexProject, exportLatexProject } = await import('../src/editor/latexSource.ts');
  const base = projectLatex(texSchema.node('doc', null, [texSchema.node('paragraph')]));
  const files = [
    { name: 'main.tex', source: '\\begin{document}\n\\input{marks}\n\\input{notes}\n\\end{document}' },
    { name: 'marks.tex', source: 'One\\footnotemark[11] and two\\footnotemark[9].\r\n\r\nThird\\footnotemark.\r\n' },
    { name: 'notes.tex', source: '% Keep\nMiddle\\footnotetext[9]{Two} text.\n\n\\footnotetext{Three}\n\n\\footnotetext[11]{First \\cite[3]{work_a}.\n\nMore \\(x^2\\).}\n' },
    { name: 'refs.bib', source: '@book{work_a,title={Title}}' },
  ];
  const result = importLatexProject(base, files, 'main.tex');
  assert.equal(result.protectedCount, 0);
  assert.deepEqual(result.nodes.map(n => n.textContent), ['One and two.', 'Third.', 'Middle text.']);
  const notes = result.plan.notes!;
  assert.deepEqual(notes.map(n => [n.noteExplicitNumber, n.body]), [[11, 'First [work_a, 3].\nMore x^2.'], [9, 'Two'], [undefined, 'Three']]);
  const doc = latexTransaction(EditorState.create({ doc: base.doc }), base, result.plan)!.doc;
  const index = doc.childCount - 1;
  assert.deepEqual(exportLatexProject(projectLatex(doc, notes), index, false), files);
  const edit = (value: string) => value.replace('work_a', 'work_b').replace('x^2', 'y^2').replace('Two', 'Second').replace('Three', 'Third');
  const revised = notes.map((n, i) => ({ ...n, noteExplicitNumber: i === 0 ? 21 : n.noteExplicitNumber,
    body: edit(n.body), bodyContent: edit(n.bodyContent!) }));
  const linked = projectLatex(doc, revised);
  const exported = exportLatexProject(linked, index, false);
  assert.deepEqual(exported, files.map((file, i) => i === 1 || i === 2 ?
    { ...file, source: edit(file.source.replace('[11]', '[21]')) } : file));
  assert.deepEqual(exportLatexProject(linked, index, true), files);
  assert.deepEqual(importLatexProject(base, exported, 'main.tex').plan.notes?.map(n => n.bodyContent), revised.map(n => n.bodyContent));
  assert.throws(() => exportLatexProject(projectLatex(doc, revised.map((n, i) => i ? n : { ...n, noteExplicitNumber: 9 })), index, false), LatexError);
  const privateCopy = projectLatex(doc, revised.map((n, i) => i ? n : { ...n, visibility: 'editor_only' }));
  assert.doesNotMatch(privateCopy.source, /work_b|y\^2/);
  assert.throws(() => exportLatexProject(privateCopy, index, false), LatexError);
});

test('LaTeX split notes retain prose, position, explicit zero, comments and automatic counters', async () => {
  const { importSource, updateSource } = await import('../src/editor/latexSource.ts');
  const base = projectLatex(texSchema.node('doc', null, [texSchema.node('paragraph')]));
  const source = '% \\footnotemark[0]\r\n\\footnotetext[0]{Zero}\r\n\r\nA\\footnotemark[0] B\\footnotemark.' +
    '\r\n\\footnotetext{Auto}\r\n\r\nC\\footnotemark[8] here\\footnotetext[8]{Eight} next\\footnote{End}.';
  const review = importSource(base, source);
  assert.equal(review.protectedCount, 0);
  assert.deepEqual(review.plan.notes!.map(n => n.body), ['Zero', 'Auto', 'Eight', 'End']);
  assert.deepEqual(review.nodes.flatMap(n => n.content.content.filter(c => !c.isText).map(c => c.attrs.label)), ['0', '1', '8', '2']);
  const doc = latexTransaction(EditorState.create({ doc: base.doc }), base, review.plan)!.doc;
  const changed = review.plan.notes!.map(n => ({ ...n, body: 'New ' + n.body, bodyContent: n.bodyContent!.replace(n.body, 'New ' + n.body) }));
  const result = updateSource(projectLatex(doc, changed), doc.childCount - 1);
  assert.equal(result, source.replace(/Zero|Auto|Eight|End/g, value => 'New ' + value));
});

test('LaTeX split notes never borrow duplicate labels, reset counters, verbatim or hidden commands', async () => {
  const { importSource, updateSource } = await import('../src/editor/latexSource.ts');
  const base = projectLatex(texSchema.node('doc', null, [texSchema.node('paragraph')]));
  const source = [
    'A\\footnotemark[2]', 'B\\footnotemark[2]', '\\footnotetext[2]{Duplicate}',
    'C\\footnotemark', '\\setcounter{footnote}{9}', '\\footnotetext{Counter}',
    'D\\footnotemark[4]', '\\begin{verbatim}\n\\footnotetext[4]{Verb}\n\\end{verbatim}',
    'E\\footnotemark[5]', '\\iffalse\\footnotetext[5]{Branch}\\fi',
    '\\newcommand{\\hidden}{\\footnotetext[6]{Macro}}', 'F\\footnotemark[6]',
    'G\\footnotemark[7]', '\\footnotetext[7]{\\bad{Unsafe}}',
    'J\\footnotemark', '\\footnotetext{One}', '\\footnotetext{Two}',
    'H\\footnote{Good}', 'I\\footnotemark[8]', '\\footnotetext[8]{Fine}',
  ].join('\n\n');
  const review = importSource(base, source);
  assert.deepEqual(review.plan.notes?.map(n => n.body), ['Good', 'Fine']);
  const doc = latexTransaction(EditorState.create({ doc: base.doc }), base, review.plan)!.doc;
  assert.equal(updateSource(projectLatex(doc, review.plan.notes), doc.childCount - 1), source);
});

test('LaTeX rich notes preserve paragraphs, nested math and citation commands through edit, OMI and publication replay', async () => {
  const { importSource, updateSource } = await import('../src/editor/latexSource.ts');
  const { buildLatexExport } = await import('../src/services/exportLatex.ts');
  const { renderPublicationNoteBody } = await import('../src/services/publicationNoteBody.ts');
  const base = projectLatex(texSchema.node('doc', null, [texSchema.node('paragraph')]));
  const source = 'Text\\footnote[7]{First $a^2$ \\cite[42]{alpha,beta}.\\par Next \\[\\frac{3}{2}\\]' +
    '\\footnote{Child \\textcite{gamma}.\n\nMore $$x^3$$ \\parencite[See][p. 7]{test:1}.}}.';
  const result = importSource(base, source);
  assert.equal(result.protectedCount, 0);
  const note = result.plan.notes![0]!;
  assert.equal(JSON.parse(note.bodyContent!).content.length, 2);
  assert.match(note.body, /First a\^2 \[alpha, beta, 42\]\.\nNext/);
  assert.match(note.body, /Child \[gamma\]\.\nMore x\^3 \[See test:1, p\. 7\]/);
  const html = renderPublicationNoteBody(note, [], 'apa-7', 'en').html;
  assert.match(html, /display="inline"/);
  assert.match(html, /display="block"/);
  assert.match(html, /<br>More/);
  assert.match(html, /\[alpha, beta, 42\]/);
  const doc = latexTransaction(EditorState.create({ doc: base.doc }), base, result.plan)!.doc;
  assert.equal(updateSource(projectLatex(doc, [note]), doc.childCount - 1), source);
  const state = extractManuscriptState(createTestManuscript());
  state.sections = projectContinuousManuscriptDocument(doc.toJSON(), []);
  state.annotations = [note];
  const pkg = await buildOmiContainer({ ...state, ...createInitialVersioningEnvelope(state,
    { summary: 'Rich notes', timestamp: state.updatedAt, completeness: 'complete' }) });
  assert.ok(pkg.validForExport, JSON.stringify(pkg.diagnostics));
  const parsed = await inspectOmiContainer(pkg.bytes);
  assert.ok(parsed.validForImport, JSON.stringify(parsed.diagnostics));
  const published = buildLatexExport(parsed.manuscript!);
  assert.match(published.text, /\\cite\[42\]\{alpha,beta\}/);
  assert.match(published.text, /\\footnotetext\[.*?\]\{Child/);
  assert.deepEqual(importSource(base, published.text).plan.notes?.map(n => n.bodyContent), [note.bodyContent]);
  const edit = (text: string) => text.replace('a^2', 'b^4').replace('alpha', 'key_2').replace('test:1', 'test:2');
  const edited = { ...note, body: edit(note.body), bodyContent: edit(note.bodyContent!) };
  const changed = updateSource(projectLatex(doc, [edited]), doc.childCount - 1);
  assert.equal(importSource(base, changed).plan.notes![0]!.bodyContent, edited.bodyContent);
  const forged = { ...note, bodyContent: note.bodyContent!.replace('alpha', 'evil}\\\\input{file') };
  assert.throws(() => updateSource(projectLatex(doc, [forged]), doc.childCount - 1), LatexError);
});

test('LaTeX linked edits pair new notes across markers without splitting protected paragraphs', async () => {
  const base = projectLatex(texSchema.node('doc', null, [
    texSchema.node('paragraph', { omiBlockId: 'p' }, [texSchema.text('First.')]),
    texSchema.node('paragraph', { omiBlockId: 'q' }, [texSchema.text('Second.')]),
  ]));
  const text = base.source.replace('First.', 'First\\footnotemark.').replace('Second.',
    'Second.\n\n\\footnotetext{Paragraph.\n\n\\citep{foo} and \\citet{bar} \\autocite{baz}.}');
  const plan = planLatex(base, text);
  assert.equal(plan.notes?.length, 1);
  assert.equal(plan.notes![0]!.body, 'Paragraph.\n[foo] and [bar] [baz].');
  const doc = latexTransaction(EditorState.create({ doc: base.doc }), base, plan)!.doc;
  assert.equal(doc.childCount, 2);
  const linked = projectLatex(doc, plan.notes);
  assert.equal(planLatex(linked, linked.source.replace('First', 'Start')).changes.length, 1);
  assert.throws(() => planLatex(linked, linked.source.replace('foo', 'private')), LatexError);
  const appended = appendLatex(base, 'Body\\footnote{One\n\nTwo}.\n\nAfter.');
  assert.equal(planLatex(base, appended).notes![0]!.body, 'One\nTwo');
  for (const value of ['\\cite{a,,b}', '\\cite[\\input{x}]{b}', '\\cite{bad#key}', '$\\input{file}$', '$x%$', '\\[x', '$x$\\bad']) {
    assert.throws(() => planLatex(base, base.source.replace('First.', 'Body\\footnote{' + value + '}')), LatexError);
  }
});

test('LaTeX binds unambiguous single citations to real BibTeX identifiers and preserves unresolved keys', async () => {
  const { importSource, updateSource } = await import('../src/editor/latexSource.ts');
  const { parseReferenceInterchange } = await import('../src/services/referenceInterchange.ts');
  const { noteBibliography } = await import('../src/model/latexNoteBibliography.ts');
  const { buildLatexExport } = await import('../src/services/exportLatex.ts');
  const { records } = parseReferenceInterchange('@book{hist,title={History},author={Smith, Ann},year={2008}}');
  const bibliography = noteBibliography(records);
  const base = projectLatex(texSchema.node('doc', null, [texSchema.node('paragraph')]), [], bibliography);
  const source = 'A\\footnotemark.\n\n\\footnotetext{See \\cite[42]{hist} \\cite{unknown}\\footnote{\\cite{hist}}.}';
  const review = importSource(base, source);
  const note = review.plan.notes![0]!;
  assert.deepEqual(note.noteCitations?.map(item => [item.target, item.locator?.value]), [[records[0]!.id, '42'], [records[0]!.id, undefined]]);
  assert.match(note.body, /\[unknown\]/);
  assert.match(note.bodyContent!, /"omiCitation"/);
  const doc = latexTransaction(EditorState.create({ doc: base.doc }), base, review.plan)!.doc;
  const index = doc.childCount - 1;
  assert.equal(updateSource(projectLatex(doc, [note], bibliography), index), source);
  const changed = { ...note, bodyContent: note.bodyContent!.replace('See', 'Read'), body: note.body.replace('See', 'Read') };
  assert.equal(updateSource(projectLatex(doc, [changed], bibliography), index), source.replace('See', 'Read'));
  const manuscript = createTestManuscript();
  manuscript.sections = projectContinuousManuscriptDocument(doc.toJSON(), []);
  manuscript.annotations = [changed];
  manuscript.bibliographicRecords = records;
  assert.match(buildLatexExport(manuscript).text, /Read \\cite\[42\]\{hist\} \\cite\{unknown\}/);
  const duplicate = noteBibliography([...records, { ...records[0]!, id: 'other' }]);
  assert.throws(() => updateSource(projectLatex(doc, [changed], duplicate), index), LatexError);
  const ambiguous = importSource(projectLatex(base.doc, [], duplicate), source);
  assert.equal(ambiguous.plan.notes![0]!.noteCitations?.length ?? 0, 0);
  assert.match(ambiguous.plan.notes![0]!.body, /\[hist, 42\]/);
});

test('LaTeX BibLaTeX sources import native citations, link notes and write only edited record fields after OMI recovery', async () => {
  const { importLatexProject, exportLatexProject } = await import('../src/editor/latexSource.ts');
  const { noteBibliography } = await import('../src/model/latexNoteBibliography.ts');
  const { buildLatexExport } = await import('../src/services/exportLatex.ts');
  const base = projectLatex(texSchema.node('doc', null, [texSchema.node('paragraph')]));
  const files = [
    { name: 'paper/main.tex', source: '\\usepackage{biblatex}\n\\addbibresource[datatype=bibtex]{refs/a.bib}\n\\begin{document}\n' +
      'See \\parencite[See][42]{one,two}.\\footnote{First \\cite[5]{one}.}\n\n\\textcite{two} argues.\n\\printbibliography\n\\end{document}' },
    { name: 'paper/refs/a.bib', source: '% @book{ignored,title={Hidden}}\r\n@article{one,\r\n  TITLE = "Old",\r\n  author={Kiss, Anna}, date={2001},\r\n' +
      '  journaltitle={A {Journal}}, note={Never publish this field},\r\n}\r\n@book{two, title={Other}, year=1990}\r\n' },
    { name: 'paper/unrelated.bib', source: '@book{one,title={Private}}' },
  ];
  const result = importLatexProject(base, files, files[0]!.name);
  assert.equal(result.protectedCount, 0);
  assert.deepEqual(result.references, { total: 2, added: 2, blocked: [], resources: ['paper/refs/a.bib'] });
  const { records, groups } = result.plan.references!;
  assert.deepEqual(records.map(r => [r.title, r.containerTitle, r.issued]), [['Old', 'A Journal', '2001'], ['Other', undefined, '1990']]);
  assert.deepEqual(groups.map(g => g.citations.length), [2, 1]);
  assert.equal(groups[0]!.citations[1]!.locator?.value, '42');
  assert.equal(groups[1]!.citations[0]!.mode, 'narrative');
  assert.equal(result.plan.notes![0]!.noteCitations![0]!.target, records[0]!.id);
  const tr = latexTransaction(EditorState.create({ doc: base.doc }), base, result.plan)!;
  assert.equal(tr.getMeta('omiInsertedReferences'), result.plan.references);
  const state = extractManuscriptState(createTestManuscript());
  state.sections = projectContinuousManuscriptDocument(tr.doc.toJSON(), []);
  state.annotations = result.plan.notes!;
  state.bibliographicRecords = records;
  state.citations = groups.flatMap(group => group.citations);
  state.citationClusters = groups.map(group => group.cluster);
  const pkg = await buildOmiContainer({ ...state, ...createInitialVersioningEnvelope(state,
    { summary: 'Bibliography', timestamp: state.updatedAt, completeness: 'complete' }) });
  assert.ok(pkg.validForExport, JSON.stringify(pkg.diagnostics));
  const parsed = await inspectOmiContainer(pkg.bytes);
  assert.ok(parsed.validForImport, JSON.stringify(parsed.diagnostics));
  const m = parsed.manuscript!;
  const publication = buildLatexExport(m);
  assert.match(publication.text, /\\parencite\[See\]\[42\]\{one,two\}/);
  assert.doesNotMatch(publication.text, /Never publish|Private|@book/);
  const doc = texSchema.nodeFromJSON(buildContinuousManuscriptDocument(m.sections));
  const linked = () => projectLatex(doc, m.annotations, noteBibliography(m.bibliographicRecords, 'apa-7', 'en', m.citations));
  const index = doc.childCount - 1;
  assert.deepEqual(exportLatexProject(linked(), index, false), files);
  m.bibliographicRecords![0]!.title = 'New & old';
  m.bibliographicRecords![0]!.contributors[0]!.givenName = 'Erika';
  m.bibliographicRecords![1]!.issued = '1991';
  m.citations.find(c => c.locator)!.locator!.value = '71';
  const output = exportLatexProject(linked(), index, false);
  assert.equal(output[0]!.source, files[0]!.source.replace('[42]', '[71]'));
  assert.equal(output[1]!.source, files[1]!.source.replace('Old', 'New \\& old').replace('Anna', 'Erika').replace('1990', '1991'));
  assert.equal(output[2]!.source, files[2]!.source);
  assert.deepEqual(exportLatexProject(linked(), index, true), files);
  const again = importLatexProject(base, output, files[0]!.name);
  assert.equal(again.plan.references?.records[0]?.title, 'New & old');
  assert.equal(again.plan.references?.groups[0]?.citations[1]?.locator?.value, '71');
  m.bibliographicRecords![0]!.title = 'Escaped}\\input{file}';
  assert.throws(() => exportLatexProject(linked(), index, false), LatexError);
});

test('LaTeX BibTeX edits escape plain punctuation once and reject raw backslashes', async () => {
  const { importLatexProject, exportLatexProject } = await import('../src/editor/latexSource.ts');
  const { noteBibliography } = await import('../src/model/latexNoteBibliography.ts');
  const base = projectLatex(texSchema.node('doc', null, [texSchema.node('paragraph')]));
  const files = [
    { name: 'main.tex', source: 'See \\cite{work}.\n\\bibliography{refs}\n' },
    { name: 'refs.bib', source: '@book{work, title="Old", publisher={A \\& B}, note={\\emph{Original}}}\n' },
  ];
  const { plan } = importLatexProject(base, files, 'main.tex');
  const doc = latexTransaction(EditorState.create({ doc: base.doc }), base, plan)!.doc;
  const { records, groups } = plan.references!;
  const record = records[0]!;
  const save = (original = false) => exportLatexProject(projectLatex(doc, [], noteBibliography(
    records, 'apa-7', 'en', groups[0]!.citations)), doc.childCount - 1, original);
  record.title = 'Ár $5 & 25% #1_A';
  record.publisher = 'A && B';
  const output = save();
  assert.equal(output[1]!.source, files[1]!.source.replace('Old', 'Ár \\$5 \\& 25\\% \\#1\\_A').replace('A \\& B', 'A \\&\\& B'));
  const restored = importLatexProject(base, output, 'main.tex').plan.references!.records[0]!;
  assert.equal(restored.title, record.title);
  assert.equal(restored.publisher, record.publisher);
  for (const value of ['one\\two', 'end\\', 'A \\& B', '\\\\', '\\input file']) {
    record.title = value;
    assert.throws(() => save(), LatexError);
    assert.deepEqual(save(true), files);
  }
});

test('LaTeX BibTeX follows only literal local resources and protects duplicate keys, dynamic values and unknown citations', async () => {
  const { importLatexProject, exportLatexProject } = await import('../src/editor/latexSource.ts');
  const { noteBibliography } = await import('../src/model/latexNoteBibliography.ts');
  const base = projectLatex(texSchema.node('doc', null, [texSchema.node('paragraph')]));
  const files = [
    { name: 'main.tex', source: '% \\bibliography{private}\n\\newcommand{\\lib}{\\bibliography{private}}\n' +
      '\\begin{document}\n\\input{part}\n\\bibliographystyle{plain}\n\\bibliography{a,b}\n\\end{document}' },
    { name: 'part.tex', source: 'See \\cite{ok}.\\footnote{Also \\cite{repeat}.}\n\n' +
      'Mix \\cite{ok} \\cite{missing}.\n\n\\cite{repeat}\n\n\\cite{macro}\n' },
    { name: 'a.bib', source: '@comment{comment}\n@book{ok,title={Stable},year=1998}\n@article{repeat,title={One}}' },
    { name: 'b.bib', source: '@book{repeat,title={Two}}\n@string{ab="ABC"}\n@book{macro,title=ab # " C"}' },
    { name: 'private.bib', source: '@book{ok,title={Secret}}' },
  ];
  const result = importLatexProject(base, files, 'main.tex');
  assert.equal(result.protectedCount, 3);
  assert.deepEqual(result.references?.blocked.sort(), ['macro', 'repeat']);
  const { records, groups } = result.plan.references!;
  assert.equal(groups.length, 1);
  assert.deepEqual(records.map(item => item.title), ['Stable']);
  assert.match(result.plan.notes![0]!.body, /\[repeat\]/);
  const doc = latexTransaction(EditorState.create({ doc: base.doc }), base, result.plan)!.doc;
  const bibliography = noteBibliography(records, 'apa-7', 'en', groups[0]!.citations);
  records[0]!.publisher = 'Edited';
  const linked = projectLatex(doc, result.plan.notes, bibliography);
  const output = exportLatexProject(linked, doc.childCount - 1, false);
  assert.match(output[2]!.source, /publisher = \{Edited\}/);
  assert.deepEqual(output.slice(3), files.slice(3));
  assert.doesNotMatch(linked.source, /Secret|@book/);
  assert.throws(() => planLatex(linked, linked.source.replace('See ', 'See \\cite{unknown} ')), LatexError);
  const added = planLatex(linked, linked.source.replace('See ', 'See \\citep[8]{ok} '));
  assert.equal(added.references!.groups[0]!.citations[0]!.target, records[0]!.id);
  const unsafe = importLatexProject(base, [{ name: 'p.tex', source: '\\addbibresource{https://example.test/a.bib}\n\\bibliography{missing}' }], 'p.tex');
  assert.deepEqual(unsafe.dependencies.map(issue => issue.reason), ['computed', 'missing']);
  assert.equal(unsafe.plan.references, undefined);
});

test('LaTeX project keys stay scoped to the declared databases when the manuscript already has references', async () => {
  const { importLatexProject, exportLatexProject } = await import('../src/editor/latexSource.ts');
  const { noteBibliography } = await import('../src/model/latexNoteBibliography.ts');
  const base = projectLatex(texSchema.node('doc', null, [texSchema.node('paragraph')]));
  const files = [
    { name: 'paper.tex', source: '\\begin{document}\nSee \\cite{ok}.\\footnote{Also \\cite{ok}.}\n\n\\cite{other}\n\\bibliography{a}\n\\end{document}' },
    { name: 'a.bib', source: '@book{ok,title={Stable},year=1998}\n@book{bad,title={Bad},url={javascript:alert(1)}}' },
  ];
  const previous = importLatexProject(base, [files[0]!, { name: 'a.bib', source:
    '@book{ok,title={Stable},year=1998}\n@book{other,title={Outside}}' }], 'paper.tex');
  const records = previous.plan.references!.records;
  const start = () => projectLatex(base.doc, [], noteBibliography(records));
  const result = importLatexProject(start(), files, 'paper.tex');
  assert.equal(result.protectedCount, 1);
  assert.deepEqual(result.references?.blocked, ['bad']);
  assert.equal(result.plan.references!.records.length, 0);
  const items = result.plan.references!.groups[0]!.citations;
  assert.equal(items[0]!.target, records[0]!.id);
  const doc = latexTransaction(EditorState.create({ doc: base.doc }), start(), result.plan)!.doc;
  const linked = () => projectLatex(doc, result.plan.notes, noteBibliography(records, 'apa-7', 'en', items));
  const index = doc.childCount - 1;
  records[0]!.publisher = 'Unrelated library edit';
  assert.deepEqual(exportLatexProject(linked(), index, false), files);
  items[0]!.target = records[1]!.id;
  assert.throws(() => exportLatexProject(linked(), index, false), LatexError);
  items[0]!.target = records[0]!.id;
  result.plan.notes![0]!.noteCitations![0]!.target = records[1]!.id;
  assert.throws(() => exportLatexProject(linked(), index, false), LatexError);
  assert.deepEqual(exportLatexProject(linked(), index, true), files);
  records[0]!.issued = '2021';
  assert.deepEqual(importLatexProject(start(), files, 'paper.tex').references?.blocked.sort(), ['bad', 'ok']);
});

test('LaTeX nested references and cleveref groups retain targets through OMI save, relabelling and publication', async () => {
  const { importLatexProject, exportLatexProject, manuscriptFiles } = await import('../src/editor/latexSource.ts');
  const { latexAsset } = await import('../src/editor/latexAssets.ts');
  const { renameNamedAnchor } = await import('../src/model/namedAnchors.ts');
  const { synchronizeCrossReferenceLabels, validateCrossReferences } = await import('../src/model/crossReferences.ts');
  const { buildLatexExport } = await import('../src/services/exportLatex.ts');
  const base = projectLatex(texSchema.node('doc', null, [texSchema.node('paragraph', { omiBlockId: 'original' })]));
  const files = [
    { name: 'main.tex', source: '\\documentclass{article}\n\\usepackage{amsmath,graphicx,hyperref,cleveref}\n\\begin{document}\n' +
      '\\input{first}\n\\input{other}\n\\end{document}\n' },
    { name: 'first.tex', source: '\\section{Main}\\label{main}\r\nSee \\Cref{sec:a, tab:t}.\\footnote{See \\nameref{sec:a}.\\footnote[7]{Also \\ref{sec:a}.}}\r\n' +
      '\r\n% \\label{sec:a}\r\n\\begin{verbatim}\r\n\\ref{sec:a}\r\n\\end{verbatim}\r\n' },
    { name: 'other.tex', source: '\\section{Results}\n\\label{sec:a}\n\\begin{table}\n\\begin{tabular}{lr}\nA & \\cref{main,sec:a} \\\\\n\\end{tabular}\n' +
      '\\caption{From \\nameref{sec:a}}\\label{tab:t}\n\\end{table}\n' +
      '\\begin{figure}\n\\includegraphics{x.png}\n\\caption{Diagram \\ref{sec:a}}\\label{fig:x}\n\\end{figure}\n' },
    { name: 'unused.tex', source: '\\label{sec:a}\\ref{sec:a}' },
  ];
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const assets = [latexAsset('x.png', png)];
  const review = importLatexProject(base, files, 'main.tex', { assets });
  assert.deepEqual(review.issues, []);
  assert.equal(review.labelsReview.linked, 8);
  const { namedAnchors, crossReferences } = review.plan.links!;
  assert.equal(crossReferences[2]!.displayStyle, 'title');
  const tr = latexTransaction(EditorState.create({ doc: base.doc }), base, review.plan)!;
  const state = extractManuscriptState(createTestManuscript());
  state.namedAnchors = namedAnchors;
  state.crossReferences = crossReferences;
  state.annotations = review.plan.notes!;
  state.sections = synchronizeCrossReferenceLabels(projectContinuousManuscriptDocument(tr.doc.toJSON(), []), crossReferences);
  assert.deepEqual(validateCrossReferences(state), []);
  const pkg = await buildOmiContainer({ ...state, ...createInitialVersioningEnvelope(state,
    { summary: 'Nested references', timestamp: state.updatedAt, completeness: 'complete' }) });
  assert.ok(pkg.validForExport, JSON.stringify(pkg.diagnostics));
  const parsed = await inspectOmiContainer(pkg.bytes);
  assert.ok(parsed.validForImport, JSON.stringify(parsed.diagnostics));
  const m = parsed.manuscript!;
  const doc = texSchema.nodeFromJSON(buildContinuousManuscriptDocument(m.sections));
  const linked = () => projectLatex(doc, m.annotations, undefined, m);
  const index = doc.childCount - 1;
  assert.deepEqual(exportLatexProject(linked(), index, false), files);
  m.namedAnchors![1] = renameNamedAnchor(m.namedAnchors![1]!, 'sec:new');
  const revised = exportLatexProject(linked(), index, false);
  assert.equal(revised[1]!.source, files[1]!.source.replace('sec:a, ', 'sec:new,').replace('nameref{sec:a}', 'nameref{sec:new}').replace('Also \\ref{sec:a}', 'Also \\ref{sec:new}'));
  assert.equal(revised[2]!.source, files[2]!.source.replaceAll('sec:a', 'sec:new'));
  assert.deepEqual(revised[3], files[3]);
  assert.deepEqual(exportLatexProject(linked(), index, true), files);
  for (const text of [linked().source, manuscriptFiles(linked()).files[0]!.source, buildLatexExport(m).text]) {
    for (const token of ['\\Cref{sec:new,tab:t}', '\\nameref{sec:new}', '\\cref{main,sec:new}', '\\label{sec:new}', 'Diagram \\ref{sec:new}']) {
      assert.ok(text.includes(token), token + ' in ' + text);
    }
  }
  const plan = planLatex(linked(), linked().source.replace('\\Cref{sec:new,tab:t}', '\\cref{main,fig:x}'));
  assert.deepEqual(plan.links!.crossReferences.map(r => r.targetId), [m.namedAnchors![0]!.targetId, m.namedAnchors![3]!.targetId]);
  assert.deepEqual(plan.links!.crossReferences.map(r => r.id), crossReferences.slice(0, 2).map(r => r.id));
  const edited = structuredClone(m);
  const links = edited.crossReferences!;
  for (const i of [1, 2, 5, 6, 7]) {
    links[i]!.targetId = namedAnchors[0]!.targetId;
    links[i]!.targetKind = 'section';
  }
  const changed = exportLatexProject(projectLatex(doc, edited.annotations, undefined, edited), index, false);
  assert.match(changed[1]!.source, /\\Cref\{sec:new,main\}/);
  assert.match(changed[1]!.source, /\\nameref\{main\}/);
  assert.match(changed[2]!.source, /\\cref\{main,main\}/);
  assert.match(changed[2]!.source, /\\caption\{From \\nameref\{main\}\}/);
  assert.match(changed[2]!.source, /Diagram \\ref\{main\}/);
  const again = importLatexProject(base, revised, 'main.tex', { assets });
  assert.deepEqual(again.issues, []);
  assert.equal(again.labelsReview.linked, 8);
  m.namedAnchors![1] = renameNamedAnchor(m.namedAnchors![1]!, 'main');
  assert.throws(() => exportLatexProject(linked(), index, false), LatexError);
});

test('LaTeX project record lifecycle writes only owned entries and updates grouped, note and hidden citations', async () => {
  const { importLatexProject, exportLatexProject, linkedDatabases } = await import('../src/editor/latexSource.ts');
  const { newProjectRecord } = await import('../src/editor/latexBibliography.ts');
  const { noteBibliography } = await import('../src/model/latexNoteBibliography.ts');
  const base = projectLatex(texSchema.node('doc', null, [texSchema.node('paragraph', { omiBlockId: 'start' })]));
  const files = [
    { name: 'main.tex', source: '\\begin{document}\nSee \\cite{aa, bb}.\\footnote{\\cite[3]{aa}.\\footnote{\\parencite[See][4]{aa, bb}.}}\n\\input{more}\n\\bibliography{a,b}\n\\end{document}\n' },
    { name: 'more.tex', source: '\\nocite{aa}\n% \\cite{aa}\n\\verb|\\cite{aa}|\n' },
    { name: 'a.bib', source: '% Keep\r\n@book{ aa ,title={AA},year=1997}\r\n@book{old,title={Remove}}\r\n' },
    { name: 'b.bib', source: '@article{bb, title="BB"}\n' },
    { name: 'other.bib', source: '@book{aa,title={Private}}' },
  ];
  const { plan } = importLatexProject(base, files, 'main.tex');
  const doc = latexTransaction(EditorState.create({ doc: base.doc }), base, plan)!.doc;
  const { records, groups } = plan.references!;
  const index = doc.childCount - 1;
  const linked = () => projectLatex(doc, plan.notes, noteBibliography(records, 'apa-7', 'en', groups.flatMap(g => g.citations)));
  const db = linkedDatabases(linked(), index);
  assert.deepEqual(db.map(d => d.records.length), [2, 1]);
  records[0]!.identifiers[0]!.value = 'renamed';
  records.splice(1, 1);
  records.push(newProjectRecord(db[1]!.ref, 'new_1', 'A & B'));
  const output = exportLatexProject(linked(), index, false);
  assert.equal(output[0]!.source, files[0]!.source.replaceAll('aa', 'renamed'));
  assert.equal(output[1]!.source, files[1]!.source.replace('nocite{aa}', 'nocite{renamed}'));
  assert.equal(output[2]!.source, '% Keep\r\n@book{ renamed ,title={AA},year=1997}\r\n\r\n');
  assert.equal(output[3]!.source, files[3]!.source + '@book{new_1,\n  title = {A \\& B}\n}\n');
  assert.deepEqual(output[4], files[4]);
  assert.deepEqual(exportLatexProject(linked(), index, true), files);
  assert.deepEqual(importLatexProject(base, output, 'main.tex').plan.references!.records.map(r => r.title), ['AA', 'BB', 'A & B']);
  records[0]!.identifiers[0]!.value = 'bb';
  assert.throws(() => exportLatexProject(linked(), index, false), LatexError);
  records.shift();
  assert.throws(() => exportLatexProject(linked(), index, false), LatexError);
});

test('LaTeX rename covers split note references, keeps example text and rejects partial edits', async () => {
  const { importSource, updateSource } = await import('../src/editor/latexSource.ts');
  const { renameNamedAnchor } = await import('../src/model/namedAnchors.ts');
  const base = projectLatex(texSchema.node('doc', null, [texSchema.node('paragraph')]));
  const source = '\\section{Origins}\\label{one}\nA\\footnotemark[5] \\ref{one}.\n\n' +
    '\\footnotetext[5]{See \\Cref{one,two}.}\n\\section{Result}\\label{two}\n% \\ref{one}\n' +
    '\\verb|\\ref{one}|\\pageref{one}\\hyperref[one]{one}\n';
  const review = importSource(base, source);
  assert.equal(review.labelsReview.linked, 3);
  const links = review.plan.links!;
  const doc = latexTransaction(EditorState.create({ doc: base.doc }), base, review.plan)!.doc;
  const save = () => updateSource(projectLatex(doc, review.plan.notes, undefined, links), doc.childCount - 1);
  links.namedAnchors[0] = renameNamedAnchor(links.namedAnchors[0]!, 'intro');
  assert.equal(save(), source.replace('label{one}', 'label{intro}').replace(' \\ref{one}.', ' \\ref{intro}.')
    .replace('Cref{one,two}', 'Cref{intro,two}').replace('pageref{one}', 'pageref{intro}').replace('hyperref[one]', 'hyperref[intro]'));
  links.namedAnchors[0] = renameNamedAnchor(links.namedAnchors[0]!, 'bad}input');
  assert.throws(save, LatexError);
  const broken = importSource(base, '\\section{A}\\label{a}\nA\\footnote{\\cref{a,unknown}}\n\n\\Cref{a,}\n\n\\ref{a,a}\n\n' +
    '\\cref{' + Array(65).fill('a').join(',') + '}\n\n\\ref{a}');
  assert.equal(broken.plan.notes?.length, 0);
  assert.equal(broken.labelsReview.linked, 1);
  assert.equal(broken.protectedCount, 4);
});

test('LaTeX bibliography key changes follow literal parents after macros and block computed dependencies', async () => {
  const { importLatexProject, exportLatexProject } = await import('../src/editor/latexSource.ts');
  const { noteBibliography } = await import('../src/model/latexNoteBibliography.ts');
  const base = projectLatex(texSchema.node('doc', null, [texSchema.node('paragraph')]));
  for (const relation of ['{p}', 'parentKey', '"p" # suffix']) {
    const source = '@book{p,title={Parent}}\n@incollection{child,title={A},month=jan,note=prefix # {, vol. 2},crossref=' + relation + '}';
    const files = [{ name: 'main.tex', source: 'Study.\n\\bibliography{a}\n' }, { name: 'a.bib', source }];
    const { plan } = importLatexProject(base, files, 'main.tex');
    const doc = latexTransaction(EditorState.create({ doc: base.doc }), base, plan)!.doc;
    const records = plan.references!.records;
    assert.equal(records.length, 1);
    const update = () => exportLatexProject(projectLatex(doc, [], noteBibliography(records)), doc.childCount - 1, false);
    assert.deepEqual(update(), files);
    records[0]!.identifiers[0]!.value = 'parent';
    if (relation === '{p}') assert.equal(update()[1]!.source, source.replace('{p,', '{parent,').replace('{p}', '{parent}'));
    else assert.throws(update, LatexError);
    records.pop();
    assert.throws(update, LatexError);
  }
});

test('LaTeX project record dependencies and OMI recovery protect uncited parents and other libraries', async () => {
  const { importLatexProject, exportLatexProject, linkedDatabases } = await import('../src/editor/latexSource.ts');
  const { newProjectRecord } = await import('../src/editor/latexBibliography.ts');
  const { noteBibliography } = await import('../src/model/latexNoteBibliography.ts');
  const base = projectLatex(texSchema.node('doc', null, [texSchema.node('paragraph', { omiBlockId: 'original' })]));
  const files = [
    { name: 'main.tex', source: '\\addbibresource{a.bib}\n\\addbibresource{b.bib}\n\\begin{document}\nText.\n\\end{document}' },
    { name: 'a.bib', source: '@book{p,title={Parent}}\n@book{unused,title={Discard}}\n' },
    { name: 'b.bib', source: '@incollection{child,title={Chapter},crossref="p",note={p}}' },
  ];
  const { plan } = importLatexProject(base, files, 'main.tex');
  const doc = latexTransaction(EditorState.create({ doc: base.doc }), base, plan)!.doc;
  const index = doc.childCount - 1;
  const records = plan.references!.records;
  const linked = () => projectLatex(doc, [], noteBibliography(records));
  const parent = records.shift()!;
  assert.throws(() => exportLatexProject(linked(), index, false), LatexError);
  records.shift();
  parent.identifiers[0]!.value = 'parent';
  records.unshift(parent);
  const db = linkedDatabases(linked(), index)[1]!;
  const added = newProjectRecord(db.ref, 'book', 'Fresh', 'book-chapter');
  records.push(added);
  const state = extractManuscriptState(createTestManuscript());
  state.bibliographicRecords = records;
  state.sections = projectContinuousManuscriptDocument(doc.toJSON(), []);
  const pkg = await buildOmiContainer({ ...state, ...createInitialVersioningEnvelope(state,
    { summary: 'Bibliography changes', timestamp: state.updatedAt, completeness: 'complete' }) });
  assert.ok(pkg.validForExport, JSON.stringify(pkg.diagnostics));
  const parsed = await inspectOmiContainer(pkg.bytes);
  assert.ok(parsed.validForImport, JSON.stringify(parsed.diagnostics));
  const m = parsed.manuscript!;
  const restored = projectLatex(texSchema.nodeFromJSON(buildContinuousManuscriptDocument(m.sections)), [], noteBibliography(m.bibliographicRecords));
  const updated = exportLatexProject(restored, restored.doc.childCount - 1, false);
  assert.equal(updated[1]!.source, '@book{parent,title={Parent}}\n\n');
  assert.equal(updated[2]!.source, files[2]!.source.replace('crossref="p"', 'crossref="parent"') + '\n@incollection{book,\n  title = {Fresh}\n}\n');
  assert.deepEqual(exportLatexProject(restored, restored.doc.childCount - 1, true), files);
  assert.throws(() => newProjectRecord(db.ref, 'a,b', 'Invalid'));
  added.title = 'Unsafe \\command';
  assert.throws(() => exportLatexProject(linked(), index, false), LatexError);
});

test('LaTeX cross-references resolve across files, retain command variants and follow native targets after OMI recovery', async () => {
  const { importLatexProject, exportLatexProject, manuscriptFiles } = await import('../src/editor/latexSource.ts');
  const { synchronizeCrossReferenceLabels, validateCrossReferences } = await import('../src/model/crossReferences.ts');
  const { buildLatexExport } = await import('../src/services/exportLatex.ts');
  const base = projectLatex(texSchema.node('doc', null, [texSchema.node('paragraph', { omiBlockId: 'original' })]));
  const files = [
    { name: 'main.tex', source: '\\documentclass{article}\n\\usepackage{amsmath,hyperref}\n\\begin{document}\n' +
      '\\input{first}\n\\input{other}\n\\end{document}\n' },
    { name: 'first.tex', source: '\\section{One}\\label{sec:one}\r\nSee \\ref{sec:two}, \\eqref{eq:sum}, \\ref{eq:sum} and \\autoref{tab:data}.\r\n' },
    { name: 'other.tex', source: '\\section{Two}\n\\label{sec:two}\n% \\label{sec:two}\n\\begin{equation}\nx+y=3\\label{eq:sum}\n\\end{equation}\n' +
      '\\begin{table}\n\\begin{tabular}{lr}\nA & 2 \\\\\n\\end{tabular}\n\\caption{Values}\\label{tab:data}\n\\end{table}\nBack \\autoref{sec:one}.' },
    { name: 'unused.tex', source: '\\section{Never}\\label{sec:one}' },
  ];
  const result = importLatexProject(base, files, 'main.tex');
  assert.deepEqual(result.issues, []);
  assert.equal(result.labelsReview.linked, 5);
  assert.deepEqual(result.labelsReview.targets, ['sec:one', 'sec:two', 'eq:sum', 'tab:data']);
  const tr = latexTransaction(EditorState.create({ doc: base.doc }), base, result.plan)!;
  assert.equal(tr.getMeta('omiInsertedCrossReferences'), result.plan.links);
  const { crossReferences, namedAnchors } = result.plan.links!;
  assert.deepEqual(crossReferences.map(r => [r.targetKind, r.displayStyle]), [
    ['section', 'number'], ['equation', 'number'], ['equation', 'number'], ['table', 'label-number'], ['section', 'label-number']]);
  assert.equal(crossReferences[0]!.targetId, result.nodes[2]!.attrs.omiSectionId);
  const state = extractManuscriptState(createTestManuscript());
  state.namedAnchors = namedAnchors;
  state.crossReferences = crossReferences;
  state.sections = synchronizeCrossReferenceLabels(projectContinuousManuscriptDocument(tr.doc.toJSON(), []), crossReferences);
  assert.deepEqual(validateCrossReferences(state), []);
  const pkg = await buildOmiContainer({ ...state, ...createInitialVersioningEnvelope(state,
    { summary: 'Cross-references', timestamp: state.updatedAt, completeness: 'complete' }) });
  assert.ok(pkg.validForExport, JSON.stringify(pkg.diagnostics));
  const parsed = await inspectOmiContainer(pkg.bytes);
  assert.ok(parsed.validForImport, JSON.stringify(parsed.diagnostics));
  const m = parsed.manuscript!;
  const doc = texSchema.nodeFromJSON(buildContinuousManuscriptDocument(m.sections));
  const linked = () => projectLatex(doc, [], undefined, m);
  const index = doc.childCount - 1;
  assert.deepEqual(exportLatexProject(linked(), index, false), files);
  for (const text of [linked().source, buildLatexExport(m).text, manuscriptFiles(linked()).files[0]!.source]) {
    for (const token of ['\\label{sec:two}', '\\ref{sec:two}', '\\eqref{eq:sum}', '\\ref{eq:sum}', '\\autoref{tab:data}', '\\label{tab:data}']) {
      assert.ok(text.includes(token), token + ' in ' + text);
    }
    assert.doesNotMatch(text, /Never|unused\.tex/);
  }
  const changedSlot = planLatex(linked(), linked().source.replace('\\ref{sec:two}', '\\autoref{sec:one}'));
  const replacement = changedSlot.links!.crossReferences[0]!;
  assert.equal(replacement.id, crossReferences[0]!.id);
  assert.equal(replacement.anchorId, crossReferences[0]!.anchorId);
  assert.equal(replacement.displayStyle, 'label-number');
  assert.equal(replacement.targetId, namedAnchors[0]!.targetId);
  assert.throws(() => planLatex(linked(), linked().source.replace('\\ref{sec:two}', '\\ref{sec:one}\\input{x}')), LatexError);
  assert.doesNotMatch(buildLatexExport(m).text, /\\section\{\}|\{sec:one\}\nOne\n/);
  const first = m.crossReferences!.find(r => r.id === crossReferences[0]!.id)!;
  first.targetId = namedAnchors[0]!.targetId;
  first.displayStyle = 'label-number';
  const updated = exportLatexProject(linked(), index, false);
  assert.equal(updated[1]!.source, files[1]!.source.replace('\\ref{sec:two}', '\\autoref{sec:one}'));
  assert.deepEqual(updated.slice(2), files.slice(2));
  assert.deepEqual(exportLatexProject(linked(), index, true), files);
  const view = linked();
  const edited = planLatex(view, view.source.replace('One}', 'New}').replace('x+y=3', 'x+y=4').replace('Values}', 'Edited}'));
  const changed = latexTransaction(EditorState.create({ doc }), view, edited)!.doc;
  const output = exportLatexProject(projectLatex(changed, [], undefined, m), index, false);
  assert.equal(output[1]!.source, updated[1]!.source.replace('One}', 'New}'));
  assert.equal(output[2]!.source, files[2]!.source.replace('x+y=3', 'x+y=4').replace('Values}', 'Edited}'));
  const more = planLatex(view, view.source.replace('See ', 'See \\ref{sec:two} and '));
  assert.equal(more.links?.crossReferences[0]?.targetId, namedAnchors[1]!.targetId);
  assert.throws(() => planLatex(view, view.source.replace('See ', 'See \\ref{missing} ')), LatexError);
  first.targetId = 'now-missing';
  assert.throws(() => exportLatexProject(linked(), index, false), LatexError);
  assert.deepEqual(exportLatexProject(linked(), index, true), files);
});

test('LaTeX cross-references protect ambiguous, mismatched and unavailable targets without creating orphan references', async () => {
  const { importSource, updateSource } = await import('../src/editor/latexSource.ts');
  const base = projectLatex(texSchema.node('doc', null, [texSchema.node('paragraph')]));
  const source = '\\section{Intro}\\label{intro}\n\\section{Second}\\label{dup}\n\\section{Third}\\label{dup}\n' +
    'See \\ref{intro}.\n\n\\eqref{intro}\n\n\\ref{dup}\n\n\\ref{missing}\n\n\\ref{bad}\n\n' +
    '\\begin{equation}\\badmacro{test}\\label{bad}\\end{equation}\n' +
    '\\begin{verbatim}\n\\label{intro}\n\\end{verbatim}\n';
  const result = importSource(base, source);
  assert.equal(result.plan.links!.crossReferences.length, 1);
  assert.deepEqual(result.labelsReview.targets, ['intro']);
  assert.deepEqual(result.labelsReview.skipped.sort(), ['bad', 'dup', 'intro', 'missing']);
  assert.equal(result.protectedCount, 5);
  const doc = latexTransaction(EditorState.create({ doc: base.doc }), base, result.plan)!.doc;
  const linked = projectLatex(doc, [], undefined, result.plan.links);
  assert.equal(updateSource(linked, doc.childCount - 1), source);
  assert.throws(() => planLatex(linked, linked.source.replace('\\label{intro}', '\\label{new}')), LatexError);
});

test('LaTeX cross-references keep a numbered figure and its label in a portable project', async () => {
  const { importLatexProject, exportLatexProject, manuscriptFiles } = await import('../src/editor/latexSource.ts');
  const { latexAsset } = await import('../src/editor/latexAssets.ts');
  const base = projectLatex(texSchema.node('doc', null, [texSchema.node('paragraph')]));
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const source = 'See \\autoref{fig:x}.\n\\begin{figure}\n\\includegraphics{x.png}\n\\caption{Diagram}\\label{fig:x}\n\\end{figure}\n';
  const files = [{ name: 'main.tex', source }];
  const review = importLatexProject(base, files, 'main.tex', { assets: [latexAsset('x.png', png)] });
  assert.equal(review.plan.links?.crossReferences[0]?.targetKind, 'figure');
  const doc = latexTransaction(EditorState.create({ doc: base.doc }), base, review.plan)!.doc;
  const linked = projectLatex(doc, [], undefined, review.plan.links);
  assert.deepEqual(exportLatexProject(linked, doc.childCount - 1, false), files);
  const portable = manuscriptFiles(linked);
  assert.match(portable.files[0]!.source, /\\caption\{Diagram\}\\label\{fig:x\}/);
  assert.equal(portable.assets.length, 1);
});

test('LaTeX cross-references accept two-column floats but never label unnumbered equations or malformed stars', async () => {
  const { scanLabels, insertTargetLabel } = await import('../src/editor/latexLabels.ts');
  const { latexContext } = await import('../src/editor/latexMacros.ts');
  const { regions } = await import('../src/editor/latexStructures.ts');
  for (const kind of ['figure', 'table', 'equation']) {
    for (const suffix of ['', '*', '**']) {
      const env = kind + suffix;
      const body = kind === 'equation' ? 'x=1' : '\\caption{Example}';
      const start = '\\begin{' + env + '}' + body;
      const end = '\\end{' + env + '}';
      const labelled = start + '\\label{item}' + end;
      const ctx = latexContext(labelled);
      const labels = scanLabels(ctx, regions(ctx));
      const numbered = !suffix || (suffix === '*' && kind !== 'equation');
      assert.equal(labels.index.targets.get('item')?.kind, numbered ? kind : undefined, env);
      assert.equal(labels.skipped.has('item'), !numbered, env);
      assert.equal(insertTargetLabel(start + end, kind, 'item'), numbered ? labelled : undefined, env);
    }
  }
});

test('LaTeX cross-references add missing labels only at safe native targets and preserve other projects with identical keys', async () => {
  const { importSource, updateSource } = await import('../src/editor/latexSource.ts');
  const base = projectLatex(texSchema.node('doc', null, [texSchema.node('paragraph')]));
  const source = '\\section{Origins}\\label{one}\nSee \\ref{one}.\n\\section{Details}\n\\begin{equation}x=2\\end{equation}\n';
  const review = importSource(base, source);
  const links = review.plan.links!;
  const ref = links.crossReferences[0]!;
  const doc = latexTransaction(EditorState.create({ doc: base.doc }), base, review.plan)!.doc;
  const linked = () => projectLatex(doc, [], undefined, links);
  const original = ref.targetId;
  ref.targetId = review.nodes[2]!.attrs.omiSectionId;
  const changed = updateSource(linked(), doc.childCount - 1);
  assert.match(changed, /\\ref\{omi-section-1\}/);
  assert.match(changed, /\\section\{Details\}\\label\{omi-section-1\}/);
  ref.targetKind = 'equation';
  ref.targetId = review.nodes[3]!.attrs.omiBlockId;
  assert.match(updateSource(linked(), doc.childCount - 1), /x=2\\label\{omi-equation-1\}\\end/);
  ref.targetKind = 'section';
  ref.targetId = original;
  const other = importSource(linked(), source);
  const combined = latexTransaction(EditorState.create({ doc }), linked(), other.plan)!.doc;
  const both = () => projectLatex(combined, [], undefined, {
    namedAnchors: [...links.namedAnchors, ...other.plan.links!.namedAnchors],
    crossReferences: [...links.crossReferences, ...other.plan.links!.crossReferences],
  });
  assert.equal(updateSource(both(), combined.childCount - 1), source);
  assert.equal(both().source.match(/\\label\{one\}/g)?.length, 1);
  other.plan.links!.crossReferences[0]!.targetId = original;
  assert.throws(() => updateSource(both(), combined.childCount - 1), LatexError);
});

test('LaTeX bounds all descendants, rolls back counters and rejects nonliteral marks', async () => {
  const { importSource } = await import('../src/editor/latexSource.ts');
  const base = projectLatex(texSchema.node('doc', null, [texSchema.node('paragraph')]));
  const chain = (levels: number) => '\\footnote{'.repeat(levels) + 'Leaf' + '}'.repeat(levels);
  const rejected = ['-1', '1.2', '', '2147483648', '\\value{counter}', '1]x[2'].map(n => 'A\\footnote[' + n + ']{Bad}');
  rejected.push('A' + chain(9), 'B' + chain(4) + '\\unknown', 'C\\footnote{Bad\\footnote{ }}',
    'D\\footnote{Lost\\footnote{\\input{missing}}}', 'E\\footnote{\\textit{bad\\footnote{child}}}');
  const source = [...rejected, 'F' + chain(8), 'G\\footnote [ 0021 ] {Valid} H\\footnote{After}'].join('\n\n');
  const result = importSource(base, source);
  assert.equal(result.protectedCount, rejected.length);
  assert.equal(result.plan.notes?.length, 3);
  assert.equal(result.nodes[0]!.lastChild!.attrs.label, '1');
  assert.equal(result.nodes[1]!.child(1).attrs.label, '21');
  assert.equal(result.nodes[1]!.lastChild!.attrs.label, '9');
  assert.throws(() => planLatex(base, appendLatex(base, 'A' + chain(9))), LatexError);
  const many = importSource(base, 'A' + chain(2).repeat(1000) + '\n\nB\\footnote{Over}');
  assert.equal(many.plan.notes?.length, 1000);
  assert.equal(many.protectedCount, 1);
});

test('LaTeX footnotes reject unsupported bodies and discard notes from partially parsed blocks', async () => {
  const { importSource, updateSource } = await import('../src/editor/latexSource.ts');
  const base = projectLatex(texSchema.node('doc', null, [texSchema.node('paragraph')]));
  const source = [
    'A\\footnote{Lost}\\unknown{command}', 'B\\footnote{\\footnote{\\bad{Nested}}}', 'C\\footnote[abc]{Special}',
    'D\\footnotemark', 'E\\footnote{\\cite{record,}}', 'F\\footnote{  }', 'G\\footnote{' + 'x'.repeat(16385) + '}',
    'H\\footnote{Kept}',
  ].join('\n\n');
  const result = importSource(base, source);
  assert.equal(result.protectedCount, 7);
  assert.equal(result.nodes.length, 1);
  assert.deepEqual(result.plan.notes?.map(n => n.body), ['Kept']);
  assert.equal(result.nodes[0]!.lastChild!.attrs.label, '1');
  const doc = latexTransaction(EditorState.create({ doc: base.doc }), base, result.plan)!.doc;
  assert.equal(updateSource(projectLatex(doc, result.plan.notes), 2), source);
});

test('LaTeX footnotes in project macros retain their source file and repeated inputs must agree', async () => {
  const { importLatexProject, exportLatexProject } = await import('../src/editor/latexSource.ts');
  const base = projectLatex(texSchema.node('doc', null, [texSchema.node('paragraph')]));
  const files = [
    { name: 'main.tex', source: '\\newcommand{\\fn}[1]{\\footnote{#1}}\n\\begin{document}\n\\input{a}\n\n\\input{a}\n\\end{document}' },
    { name: 'a.tex', source: 'Body\\fn{Berlin}.\r\n' },
  ];
  const result = importLatexProject(base, files, 'main.tex');
  const notes = result.plan.notes!;
  assert.equal(notes.length, 2);
  const doc = latexTransaction(EditorState.create({ doc: base.doc }), base, result.plan)!.doc;
  const index = doc.childCount - 1;
  const edited = notes.map(n => ({ ...n, body: 'Buda', bodyContent: undefined }));
  const restored = texSchema.nodeFromJSON(JSON.parse(JSON.stringify(doc)));
  assert.deepEqual(exportLatexProject(projectLatex(restored, edited), index, true), files);
  assert.deepEqual(exportLatexProject(projectLatex(restored, edited), index, false),
    [files[0], { name: 'a.tex', source: 'Body\\fn{Buda}.\r\n' }]);
  assert.throws(() => exportLatexProject(projectLatex(doc, [edited[0]!, notes[1]!]), index, false), LatexError);
});

test('LaTeX adds a new native footnote from the linked editor and exports it into the original paragraph', async () => {
  const { importSource, updateSource } = await import('../src/editor/latexSource.ts');
  const base = projectLatex(texSchema.node('doc', null, [texSchema.node('paragraph')]));
  const imported = importSource(base, 'Source.');
  const doc = latexTransaction(EditorState.create({ doc: base.doc }), base, imported.plan)!.doc;
  const linked = projectLatex(doc);
  const text = 'Source\\footnote{Price \\#1 is 20\\%.}.';
  const plan = planLatex(linked, linked.source.replace('Source.', text));
  assert.equal(plan.notes?.[0]?.body, 'Price #1 is 20%.');
  assert.equal(plan.notes?.[0]?.targetBlockId, doc.child(1).attrs.omiBlockId);
  const changed = latexTransaction(EditorState.create({ doc }), linked, plan)!.doc;
  assert.equal(updateSource(projectLatex(changed, plan.notes), 2), text);
});

async function readTexSample(source: string) {
  const { importSource, updateSource } = await import('../src/editor/latexSource.ts');
  const doc = texSchema.node('doc', null, [texSchema.node('paragraph', { omiBlockId: 'original' })]);
  const base = projectLatex(doc);
  const review = importSource(base, source);
  const tr = latexTransaction(EditorState.create({ doc }), base, review.plan)!;
  const linked = projectLatex(tr.doc);
  assert.equal(updateSource(linked, tr.doc.childCount - 1), source);
  const rewrite = (value: string) => {
    const plan = planLatex(linked, value);
    const changed = latexTransaction(EditorState.create({ doc: tr.doc }), linked, plan)!.doc;
    return updateSource(projectLatex(changed), changed.childCount - 1);
  };
  return { ...review, linked: linked.source, rewrite };
}

test('LaTeX expands named macros, optional defaults and nested arguments in declaration order', async () => {
  const source = String.raw`% \def\fake{Hidden}
\documentclass{article}
\newcommand{\name}[1]{\textbf{#1}}
\providecommand{\name}[1]{Wrong}
\NewDocumentCommand{\study}{O{Author}m}{\section{#1 — \name{#2}}}
\def\swap#1#2{\textit{#2} and \name{#1}}
\begin{document}
\study[Kiss]{History}
\swap{Farkas}{Kovács}

\renewcommand{\name}[1]{\textsc{#1}}
\study{Results}
\end{document}`.replaceAll('\n', '\r\n');
  const { nodes, stats, protectedCount, linked, rewrite } = await readTexSample(source);
  assert.equal(protectedCount, 0);
  assert.equal(stats.definitions, 5);
  assert.deepEqual(nodes.map(node => node.textContent), ['Kiss — History', 'Kovács and Farkas', 'Author — Results']);
  assert.ok(linked.includes('\\textsc{Results}'));
  assert.ok(linked.includes('\\textbf{History}'));
  assert.equal(rewrite(linked.replace('History', 'Archives').replace('Farkas', 'Szabó').replace('Kovács', 'Kádár')),
    source.replace('History', 'Archives').replace('Farkas', 'Szabó').replace('Kovács', 'Kádár'));
  assert.throws(() => rewrite(linked.replace('Author — ', 'Editor — ')), LatexError);
});

test('LaTeX preserves a repeated argument and blocks inconsistent or generated edits', async () => {
  const source = '\\newcommand{\\twice}[1]{\\textbf{#1} and \\emph{#1}}\n\\twice{Two}';
  const { linked, rewrite } = await readTexSample(source);
  assert.match(linked, /\\textbf\{Two\} and \\textit\{Two\}/);
  assert.equal(rewrite(linked.replaceAll('Two', 'Három')), source.replace('Two', 'Három'));
  assert.throws(() => rewrite(linked.replace('Two', 'One')), LatexError);
  assert.throws(() => rewrite(linked.replace(' and ', ' or ')), LatexError);
});

test('LaTeX custom environments retain nested lists, theorem headings, aligned equations and booktabs data', async () => {
  const source = String.raw`\newenvironment{memo}[1]{\begin{quote}\textbf{#1}}{\end{quote}}
\newtheorem{claim}{Állítás}
\newcommand{\sq}[1]{#1^2}
\begin{document}
\begin{memo}{Summary}
\begin{itemize}
\item Main
\begin{enumerate}
\item Subitem
\end{enumerate}
\item Final
\end{itemize}
\end{memo}
\begin{claim}Test\end{claim}
\begin{align*}
\sq{x} &= 1 \\
y &= 2
\end{align*}
\begin{table}[ht]
\centering
\begin{tabular}{|l|r|}
\toprule
Heading & Count \\
\midrule
A \& B & 32 \\
\bottomrule
\end{tabular}
\caption{Data}\label{tab:result}
\end{table}
\end{document}`;
  const { nodes, issues, linked, rewrite } = await readTexSample(source);
  assert.deepEqual(issues, []);
  assert.equal(nodes[0]!.child(1).firstChild!.child(1).type.name, 'orderedList');
  assert.match(nodes[1]!.textContent, /Állítás\. Test/);
  assert.match(nodes[2]!.attrs.omiVisual.source, /\\begin\{aligned\}.*x\^2/s);
  assert.deepEqual(nodes[3]!.attrs.omiVisual.cells, [['Heading', 'Count'], ['A & B', '32']]);
  assert.equal(nodes[3]!.attrs.omiVisual.caption, 'Data');
  assert.equal(rewrite(linked.replace('Subitem', 'Nested').replace('32', '34')), source.replace('Subitem', 'Nested').replace('32', '34'));
});

test('LaTeX isolates recursion, malformed calls and active directives without expanding verbatim content', async () => {
  const source = String.raw`\def\forever{\forever}
\newcommand{\unsafe}{\input{other}}
\begin{document}
\forever

\unsafe

\begin{verbatim}
\newcommand{\other}{hello}
\unsafe
\end{verbatim}
\other

After
\end{document}`;
  const { nodes, issues, stats } = await readTexSample(source);
  assert.equal(stats.definitions, 2);
  assert.deepEqual(issues.map(issue => issue.reason), ['limit', 'unknown', 'unknown']);
  assert.equal(issues[0]!.line, 4);
  assert.equal(nodes[0]!.type.name, 'codeBlock');
  assert.ok(nodes[0]!.textContent.includes('\\unsafe'));
  assert.equal(nodes[1]!.textContent, 'After');
});

test('LaTeX static argument tests, multiline templates and math macros work in prose', async () => {
  const sample = String.raw`\NewDocumentCommand{\person}{s o m}{%
  \IfBooleanTF{#1}{\textbf{#3}}{\emph{#3}}\IfValueT{#2}{ (#2)}}
\DeclareMathOperator{\rank}{rank}
\newcommand{\square}[1]{#1^2}
\begin{document}
\person*[Editor]{Anna} and \person{Dénes}.

Value $\square{x}$ and \(\rank A\).
\end{document}`;
  const { linked, nodes, issues, rewrite } = await readTexSample(sample);
  assert.deepEqual(issues, []);
  assert.equal(nodes[0]!.textContent, 'Anna (Editor) and Dénes.');
  assert.ok(linked.includes('\\textbf{Anna} (Editor) and \\textit{Dénes}.'));
  assert.ok(linked.includes('Value \\(x^2\\) and \\(\\operatorname{rank} A\\).'));
  assert.equal(nodes[1]!.child(1).marks[0]!.type.name, 'omiInlineMath');
  assert.equal(rewrite(linked.replace('Anna', 'Berta').replace('x^2', 'y^2')),
    sample.replace('Anna', 'Berta').replace('square{x}', 'square{y}'));
});

test('LaTeX import preserves the file when expansion or nesting exceeds the budget', async () => {
  for (const text of [
    '\\newcommand{\\a}[1]{\\a{#1#1}}\n\\a{abc}',
    '\\begin{quote}'.repeat(40) + 'deep' + '\\end{quote}'.repeat(40),
    '\\def\\x{hi}\n'.repeat(1026) + '\\x',
  ]) {
    const { nodes, issues } = await readTexSample(text);
    assert.deepEqual(nodes, []);
    assert.equal(issues[0]?.reason, 'limit');
  }
});

test('LaTeX converts merged and bold table cells, and refuses overlapping spans', async () => {
  const sample = String.raw`\begin{tabular}{lrr}
\multicolumn{3}{c}{\textbf{Town}} \\
\midrule
\multirow{2}{*}{A} & 1 & 2 \\
 & 3 & 4 \\
\end{tabular}`;
  const { nodes, issues } = await readTexSample(sample);
  assert.deepEqual(issues, []);
  const table = nodes[0]!.attrs.omiVisual;
  assert.equal(table.headerRows, 1);
  assert.equal(table.cellFormats['0:0'].horizontalAlign, 'center');
  assert.equal(table.cellFormats['2:1'].horizontalAlign, 'right');
  assert.match(table.cellContent['0:0'], /"bold"/);
  assert.deepEqual(table.cells, [['Town', '', ''], ['A', '1', '2'], ['', '3', '4']]);
  assert.deepEqual(table.cellMerges, [
    { row: 0, column: 0, colSpan: 3, rowSpan: 1 }, { row: 1, column: 0, colSpan: 1, rowSpan: 2 },
  ]);
  const invalid = await readTexSample(sample.replace(' & 3 &', 'B & 3 &'));
  assert.equal(invalid.protectedCount, 1);
  assert.equal(invalid.nodes.length, 0);
});

test('LaTeX keeps both sides of dynamic branches in source and preserves comments during a static edit', async () => {
  const sample = String.raw`\newcommand{\név}[1]{\textbf{#1}}
\begin{document}
\ifnum\value{page}>2

\renewcommand{\név}[1]{#1}
Maybe

\else

Alternative

\fi
\név{Anna} % Anna
and \név{Judit}.

$$
x^2=0 \iff x=0
$$
After
\end{document}`;
  const { nodes, issues, stats, linked, rewrite } = await readTexSample(sample);
  assert.equal(stats.definitions, 1);
  assert.deepEqual(issues, [{ line: 3, reason: 'unknown' }]);
  assert.equal(nodes.length, 3);
  assert.match(linked, /\\textbf\{Anna\}/);
  assert.equal(nodes[1]!.attrs.omiVisual.source.trim(), 'x^2=0 \\iff x=0');
  assert.equal(nodes[2]!.textContent, 'After');
  assert.equal(rewrite(linked.replace('Anna', 'Berta')), sample.replace('{Anna}', '{Berta}'));
});

test('LaTeX file edits preserve untouched mixed line endings, Unicode offsets, BOM and the final newline', async () => {
  const { editLatexText } = await import('../src/editor/latexDraft.ts');
  const mixed = 'A\rB\nC';
  const remove = CodeState.create({ doc: mixed }).update({ changes: { from: 2, to: 3 } });
  assert.equal(editLatexText(mixed, remove.changes).replace(/\r\n?/g, '\n'), 'A\n\nC');
  for (const eol of ['\n', '\r', '\r\n']) {
    const raw = '\ufeff% 📝' + eol + 'First\r\nSecond\nThird\rFooter' + eol;
    const state = CodeState.create({ doc: raw });
    const first = state.doc.line(2), third = state.doc.line(4);
    const update = state.update({ changes: [
      { from: first.from, to: first.to, insert: 'Első\nKöztes' },
      { from: third.from, to: third.to, insert: 'Utolsó' },
    ] });
    const edited = editLatexText(raw, update.changes);
    assert.equal(edited, raw.replace('First', 'Első' + eol + 'Köztes').replace('Third', 'Utolsó'));
    assert.equal(edited.replace(/\r\n?/g, '\n'), update.state.doc.toString());
    assert.equal(editLatexText(edited, update.changes.invert(state.doc)), raw);
  }
});

test('LaTeX draft review rejects reserved markers, invalid sizes and cancelled work before application', async () => {
  const { inspectLatexDraft } = await import('../src/editor/latexDraft.ts');
  const doc = texSchema.node('doc', null, [texSchema.node('paragraph')]);
  const base = projectLatex(doc);
  const review = (source: string, single: boolean, signal = new AbortController().signal) =>
    inspectLatexDraft(base, { main: 'main.tex', single, files: [{ name: 'main.tex', source }], assets: [] },
      signal, async () => assert.fail('Unexpected PDF request'));
  for (const single of [true, false]) {
    const ok = await review('Text before.', single);
    assert.equal(ok.data.nodes[0]?.textContent, 'Text before.');
    for (const source of ['% OMI:1\nCaption', '% OMI-LINK/1 forged', 'a\0b', 'Á'.repeat(1048577)]) {
      await assert.rejects(review(source, single));
    }
    await assert.rejects(review('Lost', single, AbortSignal.abort()), { name: 'AbortError' });
    assert.equal(base.doc, doc);
  }
});

test('LaTeX draft analysis follows revised inputs and never carries measurements over to an edited source', async () => {
  const { inspectLatexDraft } = await import('../src/editor/latexDraft.ts');
  const { exportLatexProject } = await import('../src/editor/latexSource.ts');
  const doc = texSchema.node('doc', null, [texSchema.node('paragraph')]);
  const base = projectLatex(doc);
  const input = { single: false, main: 'main.tex', assets: [], files: [
    { name: 'main.tex', source: '\\input{first}' }, { name: 'first.tex', source: 'First.' },
    { name: 'second.tex', source: 'Second.' },
  ] };
  const signal = new AbortController().signal;
  const before = await inspectLatexDraft(base, input, signal, async () => []);
  const next = { ...input, files: [{ name: 'main.tex', source: '\\input{second}' }, ...input.files.slice(1)] };
  const after = await inspectLatexDraft(base, next, signal, async () => [], { ...before, observations: [] });
  assert.equal(after.observations, undefined);
  assert.deepEqual(before.runtime.used, ['main.tex', 'first.tex']);
  assert.deepEqual(after.runtime.used, ['main.tex', 'second.tex']);
  assert.equal(after.data.nodes[0]?.textContent, 'Second.');
  const result = latexTransaction(EditorState.create({ doc }), base, after.data.plan)!.doc;
  assert.deepEqual(exportLatexProject(projectLatex(result), result.childCount - 1, true), next.files);
});

test('LaTeX draft reuses only matching PDF previews and rejects late pages after cancellation', async () => {
  const { inspectLatexDraft } = await import('../src/editor/latexDraft.ts');
  const { latexAsset } = await import('../src/editor/latexAssets.ts');
  const base = projectLatex(texSchema.node('doc', null, [texSchema.node('paragraph')]));
  const name = 'figure.pdf';
  const assets = [latexAsset(name, new TextEncoder().encode('%PDF-1.4'))];
  const main = 'main.tex';
  const input = (page: number) => ({ assets, single: false, main,
    files: [{ name: main, source: '\\includegraphics[page=' + page + ']{figure.pdf}' }] });
  const image = { name, count: 2, page: 1, width: 10, height: 10, src: 'data:image/png;base64,iVBORw0KGgo=' };
  const controller = new AbortController();
  const first = await inspectLatexDraft(base, input(1), controller.signal, async () => [image]);
  assert.equal(first.data.nodes[0]?.attrs.omiVisual.kind, 'image');
  const again = await inspectLatexDraft(base, input(1), controller.signal, async () => assert.fail('cached'), first);
  assert.equal(again.pdfPages, first.pdfPages);
  const missing = await inspectLatexDraft(base, { ...input(1), assets: [...assets] }, controller.signal, async () => [], first);
  assert.equal(missing.missingPages, true);
  await assert.rejects(inspectLatexDraft(base, input(2), controller.signal, async () => {
    controller.abort();
    return [{ ...image, page: 2 }];
  }, first), { name: 'AbortError' });
});

async function projectSample(files: { name: string; source: string }[], main = 'main.tex') {
  const { importLatexProject, exportLatexProject } = await import('../src/editor/latexSource.ts');
  const doc = texSchema.node('doc', null, [texSchema.node('paragraph', { omiBlockId: 'original' }, texSchema.text('Keep me'))]);
  const base = projectLatex(doc);
  const review = importLatexProject(base, files, main);
  const state = EditorState.create({ doc, plugins: [history()] });
  const result = state.apply(latexTransaction(state, base, review.plan)!);
  assert.ok(undo(result, tr => assert.ok(result.apply(tr).doc.eq(doc))));
  const linked = projectLatex(result.doc);
  const index = result.doc.childCount - 1;
  for (const original of [true, false]) assert.deepEqual(exportLatexProject(linked, index, original), files);
  const rewrite = (value: string) => {
    const changed = latexTransaction(result, linked, planLatex(linked, value))!.doc;
    return exportLatexProject(projectLatex(changed), index, false);
  };
  return { ...review, result, linked: linked.source, rewrite, index };
}

test('LaTeX project resolves class, package and nested inputs, and writes changes to the right file after OMI recovery', async () => {
  const files = [
    { name: 'study/main.tex', source: '\uFEFF\\documentclass{journal}\r\n\\usepackage[review]{custom,other}\r\n\\begin{document}\r\n\\include{parts/one}\r\n\\end{document}\r\n' },
    { name: 'study/custom.sty', source: '\\RequirePackage{shared}\n\\newcommand{\\authorname}[1]{\\person{#1}}\n\\endinput\n\\renewcommand{\\person}[1]{bad}' },
    { name: 'study/shared.sty', source: '\\newcommand{\\person}[1]{\\textbf{#1}}' },
    { name: 'study/journal.cls', source: '\\LoadClass{article}\n\\newcommand{\\chaptertitle}[1]{\\section{#1}}' },
    { name: 'study/parts/one.tex', source: '\\chaptertitle{History}\n\\input{parts/sub}\n\\authorname{Anna} % Anna' },
    { name: 'study/parts/sub.tex', source: '\uFEFF% comment\r\n\\authorname{Kiss}\r\n\r\n\\other{Unrecognized}\r\n' },
    { name: 'study/unused.tex', source: '\\renewcommand{\\person}[1]{Unused}' },
    { name: 'study/refs.bib', source: '@book{Kiss, title={Private}}' },
  ];
  const sample = await projectSample(files, files[0]!.name);
  assert.deepEqual(sample.nodes.map(n => n.textContent), ['History', 'Kiss', 'Anna']);
  assert.deepEqual(sample.dependencies.map(d => d.target), ['article', 'other']);
  assert.deepEqual(sample.issues, [{ name: 'study/parts/sub.tex', line: 4, reason: 'unknown' }]);
  assert.match(sample.linked, /\\textbf\{Anna\}/);
  assert.ok(!sample.used.includes('study/unused.tex'));
  assert.ok(!sample.linked.includes('Private'));
  const manuscript = createTestManuscript();
  manuscript.sections = projectContinuousManuscriptDocument(sample.result.doc.toJSON(), []);
  assert.doesNotMatch(JSON.stringify(publicPublicationManuscript(manuscript).sections), /Private|authorname|unused\.tex/);
  const snapshot = extractManuscriptState(manuscript);
  const archive = await buildOmiContainer({ ...snapshot, ...createInitialVersioningEnvelope(snapshot,
    { summary: 'Multi-file import', timestamp: snapshot.updatedAt, completeness: 'complete' }) });
  assert.ok(archive.validForExport, JSON.stringify(archive.diagnostics));
  const parsed = await inspectOmiContainer(archive.bytes);
  assert.ok(parsed.validForImport, JSON.stringify(parsed.diagnostics));
  const doc = texSchema.nodeFromJSON(buildContinuousManuscriptDocument(parsed.manuscript!.sections));
  const linked = projectLatex(doc);
  const { exportLatexProject } = await import('../src/editor/latexSource.ts');
  const edited = latexTransaction(EditorState.create({ doc }), linked, planLatex(linked,
    linked.source.replace('History', 'Archives').replace('Anna', 'Judit').replace('Kiss', 'Szabó')))!.doc;
  const output = exportLatexProject(projectLatex(edited), sample.index, false);
  assert.deepEqual(output, files.map((f, i) => i === 4 ? { ...f, source: f.source.replace('History', 'Archives').replace('Anna', 'Judit') }
    : i === 5 ? { ...f, source: f.source.replace('Kiss', 'Szabó') } : f));
  const changed = EditorState.create({ doc }).tr.insertText('!', doc.content.size - 1).doc;
  assert.throws(() => exportLatexProject(projectLatex(changed), sample.index, false), LatexError);
});

test('LaTeX project treats repeated input edits as a single checked change', async () => {
  const files = [{ name: 'main.tex', source: '\\begin{document}\n\\input{part}\n\\input part.tex\n\\end{document}' },
    { name: 'part.tex', source: 'Repeated' }];
  const { linked, rewrite } = await projectSample(files);
  assert.equal(linked.split('Repeated').length, 3);
  assert.throws(() => rewrite(linked.replace('Repeated', 'Once')), LatexError);
  assert.deepEqual(rewrite(linked.replaceAll('Repeated', 'Both')), [files[0], { name: 'part.tex', source: 'Both' }]);
});

test('LaTeX project ignores hidden inputs, isolates cycles, missing or dynamic paths and honors includeonly', async () => {
  const files = [{ name: 'main.tex', source: String.raw`% \input{comment}
\newcommand{\later}{\input{unused}}
\includeonly{one}
\begin{document}
\iftrue
\input{conditional}
\fi
\begin{verbatim}
\input{verbatim}
\end{verbatim}
\include{two}
\include{one}
\input{\computed}
\input{../escape}
\input{missing}
After
\end{document}
\input{after}` }, { name: 'one.tex', source: '\\input{main}\nHello' }, { name: 'two.tex', source: 'Hidden' },
  { name: 'other/missing.tex', source: 'Wrong' }];
  const { nodes, dependencies, used } = await projectSample(files);
  assert.deepEqual(dependencies.map(x => [x.name, x.line, x.reason]), [
    ['main.tex', 11, 'excluded'], ['one.tex', 1, 'cycle'], ['main.tex', 13, 'computed'], ['main.tex', 14, 'missing'], ['main.tex', 15, 'missing'],
  ]);
  assert.deepEqual(nodes.map(n => n.textContent), ['\\input{verbatim}', 'Hello', 'After']);
  assert.deepEqual(used, ['main.tex', 'one.tex']);
});

test('LaTeX project ZIP validates paths, CRC, source size, encoding and preserves unreferenced sources', async () => {
  const { readLatexFiles, latexZip, assembleLatex } = await import('../src/editor/latexFiles.ts');
  const { createStoreZip, textZipEntry } = await import('../src/services/simpleZip.ts');
  const zip = (...names: string[]) => new File([Uint8Array.from(createStoreZip(names.map(name => textZipEntry(name, 'Data'))))], 'x.zip');
  const files = [{ name: 'parts/á.tex', source: '\uFEFFÁrvíz\r\n' }, { name: 'main.tex', source: '\\input{parts/á}' },
    { name: 'cites.bib', source: '' }];
  assert.deepEqual(await readLatexFiles([new File([latexZip(files)], 'study.zip')]), { files, main: 'main.tex', assets: [] });
  assert.equal((await readLatexFiles([zip('main.tex', 'img.png')])).assets.length, 1);
  for (const bad of [zip('main.tex', '../a.tex'), zip('main.tex', 'MAIN.tex'), zip('main.tex', '/root.tex'),
    zip('main.tex', 'nul.sty'), zip('main.tex', 'a.tex', 'a.tex'), zip('main.sty'), new File([new Uint8Array([0xff])], 'main.tex'),
    new File(['x'.repeat(2 * 1024 * 1024 + 1)], 'main.tex'), new File(['% OMI-ARCHIVE/1 dangerous'], 'main.tex')]) {
    await assert.rejects(() => readLatexFiles([bad]));
  }
  const bytes = new Uint8Array(await zip('main.tex').arrayBuffer());
  bytes[38] = 0;
  await assert.rejects(() => readLatexFiles([new File([bytes], 'bad.zip')]));
  assert.throws(() => assembleLatex([{ name: 'main.tex', source: '\\input{empty}\n'.repeat(520) },
    { name: 'empty.tex', source: '' }], 'main.tex'));
});

test('LaTeX project resolves macro paths in declaration order, with recursion and computed paths bounded', async () => {
  const files = [{ name: 'main.tex', source: String.raw`\usepackage{paths}
\begin{document}
\input{\chapterfile{first}}
\renewcommand{\dir}{second}
\input{\chapterfile{last}}
\input{\recursive}
\input{\directlua{blocked}}
\end{document}` },
  { name: 'paths.sty', source: '\\newcommand{\\dir}{first}\n\\newcommand{\\chapterfile}[1]{\\dir/#1}\n\\def\\recursive{\\recursive}' },
  { name: 'first/first.tex', source: 'Part one' }, { name: 'second/last.tex', source: 'Part two' }];
  const { nodes, dependencies, stats, linked, rewrite } = await projectSample(files);
  assert.deepEqual(nodes.map(n => n.textContent), ['Part one', 'Part two']);
  assert.deepEqual(dependencies.map(x => x.reason), ['limit', 'computed']);
  assert.ok(stats.names.includes('chapterfile'));
  assert.deepEqual(rewrite(linked.replace('Part two', 'Final')), [...files.slice(0, 3), { name: 'second/last.tex', source: 'Final' }]);
});

test('LaTeX runtime measurements are bounded, site-specific and preserve raw calls on writeback', async () => {
  const { importLatexProject, exportLatexPackage } = await import('../src/editor/latexSource.ts');
  const { suggestedMacros, latexSites, instrumentLatex, readMeasurements } = await import('../src/editor/latexObservation.ts');
  const source = String.raw`\documentclass{article}
\newcommand{\result}{\ifnum\value{score}>5 Passed\else Pending\fi}
\edef\initial{\arabic{score}}
\begin{document}
Start

\result. \initial. Current \arabic{score}.

% \result
\begin{verbatim}
\result
\end{verbatim}
\iftrue
\result
\fi

Current \arabic{score}.
\end{document}`;
  const files = [{ name: 'main.tex', source }];
  const sites = latexSites(files, suggestedMacros(files));
  assert.deepEqual(sites.map(s => s.call), ['\\result', '\\initial', '\\arabic{score}', '\\arabic{score}']);
  const compiled = instrumentLatex(files, sites, 'a'.repeat(32));
  assert.equal(compiled[0]!.source.split(' BMC EMC').length, 9);
  assert.doesNotMatch(compiled[0]!.source, /\\typeout/);
  assert.equal(files[0]!.source, source);
  assert.throws(() => latexSites(files, ['directlua']));
  assert.throws(() => instrumentLatex(files, sites, 'bad'));
  assert.throws(() => readMeasurements(sites, [[8, 'wrong']]));
  assert.throws(() => readMeasurements(sites, [[0, '\\input{other}']]));
  assert.deepEqual(readMeasurements(sites, [[0, 'One'], [0, 'Two']]), []);
  const observations = readMeasurements(sites, [[0, 'Passed'], [1, '8'], [2, '9'], [2, '9'], [3, '10']]);
  const doc = texSchema.node('doc', null, [texSchema.node('paragraph', { omiBlockId: 'original' })]);
  const base = projectLatex(doc);
  const review = importLatexProject(base, files, 'main.tex', { observations });
  assert.deepEqual(review.nodes.map(n => n.textContent), ['Start', 'Passed. 8. Current 9.', '\\result', 'Current 10.']);
  const state = EditorState.create({ doc });
  const result = state.apply(latexTransaction(state, base, review.plan)!);
  const linked = projectLatex(result.doc);
  const apply = (value: string) => {
    const changed = latexTransaction(result, linked, planLatex(linked, value))!.doc;
    return exportLatexPackage(projectLatex(changed), changed.childCount - 1, false);
  };
  assert.deepEqual(apply(linked.source.replace('Start', 'Introduction')).files[0]!.source, source.replace('Start', 'Introduction'));
  assert.throws(() => apply(linked.source.replace('Passed', 'Edited')), LatexError);
  const extended = apply(linked.source.replace('Start', 'A longer introduction').replace('Current 9.', 'Measured value 9.')
    .replace('Current 10.', 'Final result 10.'));
  assert.equal(extended.files[0]!.source, source.replace('Start', 'A longer introduction').replace('Current', 'Measured value').replace('Current', 'Final result'));
  for (const changed of ['100', '-10', '10.5', '20,10']) {
    assert.throws(() => apply(linked.source.replace('Current 10.', 'Current ' + changed + '.')), LatexError);
  }
  assert.throws(() => apply(linked.source.replace('Current 10.', '10 and 10.')), LatexError);
});

test('LaTeX retains measured calls inside formatting and edits only the surrounding prose across files', async () => {
  const { importLatexProject, exportLatexPackage } = await import('../src/editor/latexSource.ts');
  const { latexSites, readMeasurements, suggestedMacros } = await import('../src/editor/latexObservation.ts');
  const source = String.raw`\documentclass{article}
\newcommand{\nextitem}[1]{\stepcounter{item}\arabic{item}: #1}
\begin{document}
\input{part}
\end{document}`;
  const part = String.raw`Start \textbf{\nextitem{A}} and \textit{\nextitem{B}}.

Last \nextitem{C}.`.replaceAll('\n', '\r\n');
  const files = [{ name: 'main.tex', source }, { name: 'part.tex', source: part }];
  const sites = latexSites(files, suggestedMacros(files));
  assert.deepEqual(sites.map(s => s.call), ['\\nextitem{A}', '\\nextitem{B}', '\\nextitem{C}']);
  const opaque = String.raw`\section[\textbf{\nextitem{short}}]{\textbf{\nextitem{A}}} \unknown{\textit{\nextitem{B}}} \textit{\textbf{\nextitem{C}}}`;
  assert.deepEqual(latexSites([{ name: 'part.tex', source: opaque }], ['nextitem']).map(s => s.call), ['\\nextitem{C}']);
  const observations = readMeasurements(sites, [[0, '1: A'], [1, '2: B'], [2, '3: C']]);
  const doc = texSchema.node('doc', null, [texSchema.node('paragraph', { omiBlockId: 'original' })]);
  const base = projectLatex(doc);
  const review = importLatexProject(base, files, 'main.tex', { observations });
  assert.deepEqual(review.issues, []);
  const state = EditorState.create({ doc: latexTransaction(EditorState.create({ doc }), base, review.plan)!.doc });
  const linked = projectLatex(state.doc);
  assert.ok(linked.source.includes('Start \\textbf{1: A} and \\textit{2: B}.'));
  function save(value: string) {
    const changed = latexTransaction(state, linked, planLatex(linked, value))!.doc;
    return exportLatexPackage(projectLatex(changed), changed.childCount - 1, false);
  }
  const output = save(linked.source.replace('Start', 'First item').replace(' and ', ' followed by ').replace('Last', 'Finally'));
  assert.equal(output.files[0]!.source, source);
  assert.equal(output.files[1]!.source, part.replace('Start', 'First item').replace(' and ', ' followed by ').replace('Last', 'Finally'));
  for (const [before, after] of [['1: A', '1: D'], ['2: B', '1: A'], ['3: C', ''], ['\\textbf{1: A}', '1: A']]) {
    assert.throws(() => save(linked.source.replace(before!, after!)), LatexError);
  }
});

test('LaTeX artwork, fonts and other payloads survive native save, replacement, undo and ZIP export', async () => {
  const { importLatexProject, exportLatexPackage, replaceLatexAsset, manuscriptFiles, resolveLatexImages } = await import('../src/editor/latexSource.ts');
  const { readLatexFiles, latexZip } = await import('../src/editor/latexFiles.ts');
  const { latexAsset, assetBytes } = await import('../src/editor/latexAssets.ts');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const source = String.raw`\documentclass{article}
\graphicspath{{art/}}
\begin{document}
\begin{figure}[ht]
\centering
\includegraphics[width=.4\linewidth]{star}
\caption{Diagram}\label{fig:sample}
\end{figure}
\end{document}`.replaceAll('\n', '\r\n');
  const files = [{ name: 'main.tex', source }];
  const assets = [latexAsset('art/star.png', png), latexAsset('fonts/Study.ttf', Uint8Array.of(0, 1, 0, 0, 7)),
    latexAsset('a/table.csv', Uint8Array.of(0, 13, 10, 255)), latexAsset('b/table.csv', Uint8Array.of(8)),
    latexAsset('art/vector.svg', new TextEncoder().encode('<svg/>')), latexAsset('extra.bin', new Uint8Array())];
  const doc = texSchema.node('doc', null, [texSchema.node('paragraph', { omiBlockId: 'original' }, texSchema.text('Article'))]);
  const base = projectLatex(doc);
  const review = importLatexProject(base, files, 'main.tex', { assets });
  assert.deepEqual(review.issues, []);
  assert.equal(review.nodes[0]!.attrs.omiVisual.caption, 'Diagram');
  assert.equal(review.nodes[0]!.attrs.omiVisual.fileName, 'star.png');
  const after = latexTransaction(EditorState.create({ doc }), base, review.plan)!.doc;
  const manuscript = createTestManuscript();
  manuscript.sections = projectContinuousManuscriptDocument(after.toJSON(), []);
  assert.doesNotMatch(JSON.stringify(publicPublicationManuscript(manuscript).sections), /Study\.ttf|omiLatexAssets|table\.csv/);
  const snapshot = extractManuscriptState(manuscript);
  const archive = await buildOmiContainer({ ...snapshot, ...createInitialVersioningEnvelope(snapshot,
    { summary: 'Attachments', timestamp: snapshot.updatedAt, completeness: 'complete' }) });
  assert.ok(archive.validForExport, JSON.stringify(archive.diagnostics));
  const parsed = await inspectOmiContainer(archive.bytes);
  assert.ok(parsed.validForImport, JSON.stringify(parsed.diagnostics));
  const restored = texSchema.nodeFromJSON(buildContinuousManuscriptDocument(parsed.manuscript!.sections));
  const index = restored.childCount - 1;
  let state = EditorState.create({ doc: restored, plugins: [history()] });
  const original = projectLatex(restored);
  const external = restored.child(1);
  const tr = state.tr.setNodeMarkup(original.blocks[1]!.pos, undefined, { ...external.attrs,
    omiVisual: { ...external.attrs.omiVisual, assetId: 'local', src: '' } });
  const hydrated = await resolveLatexImages(projectLatex(tr.doc), async id => id === 'local' ? png : undefined);
  const portable = manuscriptFiles(hydrated);
  assert.deepEqual(portable.assets.map(a => a.name), ['figures/omi-2.png']);
  assert.doesNotMatch(portable.files[0]!.source, /Study\.ttf|omiLatexAssets|table\.csv/);
  const imported = importLatexProject(base, portable.files, 'main.tex', { assets: portable.assets });
  assert.equal(imported.nodes.find(n => n.attrs.omiVisual)?.attrs.omiVisual.caption, 'Diagram');
  assert.deepEqual(exportLatexPackage(original, index, false), { files, assets });
  const font = latexAsset('fonts/Study.ttf', Uint8Array.of(0, 1, 0, 0, 10));
  const replacement = replaceLatexAsset(state, original, index, font);
  state = state.apply(replacement);
  assert.ok(undo(state, tr => assert.ok(state.apply(tr).doc.eq(restored))));
  const changedPng = latexAsset('art/star.png', Uint8Array.from([...png, 0]));
  state = state.apply(replaceLatexAsset(state, projectLatex(state.doc), index, changedPng));
  const linked = projectLatex(state.doc);
  const plan = planLatex(linked, linked.source.replace('Diagram', 'Archive'));
  const edited = projectLatex(latexTransaction(state, linked, plan)!.doc);
  assert.deepEqual(exportLatexPackage(edited, index, true), { files, assets });
  const output = exportLatexPackage(edited, index, false);
  assert.equal(output.files[0]!.source, source.replace('Diagram', 'Archive'));
  assert.deepEqual(output.assets, [changedPng, font, ...assets.slice(2)]);
  const reloaded = await readLatexFiles([new File([latexZip(output.files, output.assets)], 'result.zip')]);
  assert.deepEqual(reloaded.assets, output.assets);
  assert.throws(() => assetBytes({ ...font, data: 'AAAA' }));
  assert.throws(() => latexAsset('../x.dat', png));
  assert.throws(() => latexZip(files, [font, font]));
  assert.throws(() => replaceLatexAsset(state, linked, index, latexAsset('art/star.png', Uint8Array.of(1))));
});

test('LaTeX projects admit checked SVG artwork, preserve opaque files and reject conflicting uses of a shared picture', async () => {
  const { importLatexProject, exportLatexPackage } = await import('../src/editor/latexSource.ts');
  const { latexAsset } = await import('../src/editor/latexAssets.ts');
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"><circle cx="6" cy="6" r="4" fill="red"/></svg>';
  const bytes = (s: string) => new TextEncoder().encode(s);
  const assets = [latexAsset('art/vector.svg', bytes(svg)),
    latexAsset('bad.svg', bytes(svg.replace('<circle', '<script>alert(0)</script><circle'))),
    latexAsset('appendix.pdf', bytes('%PDF-1.6\n%%EOF'))];
  const files = [{ name: 'main.tex', source: String.raw`\newcommand{\logo}{\includesvg{art/vector}}
\begin{document}
\logo

\includegraphics{art/vector.svg}

\includesvg{bad}

\includegraphics{appendix.pdf}
\end{document}` }];
  const doc = texSchema.node('doc', null, [texSchema.node('paragraph', { omiBlockId: 'original' })]);
  const base = projectLatex(doc);
  const review = importLatexProject(base, files, 'main.tex', { assets });
  assert.equal(review.nodes.length, 2);
  assert.equal(review.issues.length, 2);
  assert.equal(review.nodes[0]!.attrs.omiVisual.mediaType, 'image/svg+xml');
  const imported = latexTransaction(EditorState.create({ doc }), base, review.plan)!.doc;
  const linked = projectLatex(imported);
  const index = imported.childCount - 1;
  assert.deepEqual(exportLatexPackage(linked, index, false), { files, assets });
  const image = linked.blocks[1]!;
  const changed = EditorState.create({ doc: imported }).tr.setNodeMarkup(image.pos, undefined,
    { ...image.node.attrs, omiVisual: { ...image.node.attrs.omiVisual, src: 'data:image/svg+xml;base64,' + btoa(svg.replace('red', 'blue')) } });
  assert.throws(() => exportLatexPackage(projectLatex(changed.doc), index, false), LatexError);
});

test('LaTeX tracks nested stateful commands without replaying counters or trusting log values', async () => {
  const { suggestedMacros, latexSites, instrumentLatex, readMeasurements } = await import('../src/editor/latexObservation.ts');
  const { renderedSamples } = await import('../src/services/latexRenderedText.ts');
  const { latexPdf, tagged } = await import('./fixtures/latexPdf.ts');
  const files = [{ name: 'defs.sty', source: String.raw`\newcommand{\nextitem}[1]{\stepcounter{item}\textbf{#1}}` },
    { name: 'main.tex', source: String.raw`\newcommand{\showitem}[1]{\nextitem{#1}}
\begin{document}
\showitem {A}. \showitem{B}.
\end{document}` }];
  const sites = latexSites(files, suggestedMacros(files));
  const nonce = 'c'.repeat(32);
  assert.deepEqual(sites.map(s => s.call), ['\\showitem {A}', '\\showitem{B}']);
  const complex = [{ name: 'main.tex', source: String.raw`\NewDocumentCommand{\inner}{s O{T} m}{\stepcounter{item}#3}
\begin{document}
\inner*[Y] {A} {unrelated}. \inner{B}. \inner unbraced.
\end{document}` }];
  assert.deepEqual(latexSites(complex, suggestedMacros(complex)).map(s => s.call), ['\\inner*[Y] {A}', '\\inner{B}']);
  for (const engine of ['pdflatex', 'xelatex', 'lualatex']) {
    const source = instrumentLatex(files, sites, nonce, engine)[1]!.source;
    assert.equal(source.split('\\showitem').length, 4);
    assert.ok(source.includes('/OMI' + nonce + 'S0 BMC EMC}\\showitem {A}'));
    assert.doesNotMatch(source, /\\typeout/);
  }
  const signal = new AbortController().signal;
  const samples = async (...pages: string[]) => readMeasurements(sites,
    await renderedSamples(new Blob([latexPdf(...pages)]), nonce, sites.length, signal));
  const other = tagged('d'.repeat(32), 'Ignored');
  assert.deepEqual((await samples(other + '\n' + tagged(nonce, 'A 1'), tagged(nonce, 'B 2', 1))).map(s => s.value), ['A 1', 'B 2']);
  assert.deepEqual(await samples(tagged(nonce, 'A 1'), tagged(nonce, 'A 3')), []);
  assert.deepEqual(await samples(...tagged(nonce, 'A 1').split('\n')), []);
  assert.deepEqual(await samples(tagged(nonce, '')), []);
  await assert.rejects(samples(tagged(nonce, 'bogus', 6)));
});

test('LaTeX PDF pages, artwork edits and replacements round-trip independently while the source remains recoverable', async () => {
  const { importLatexProject, exportLatexPackage, replaceLatexAsset, linkedPdfFigures } = await import('../src/editor/latexSource.ts');
  const { latexAsset, assetBytes, changePdfReference } = await import('../src/editor/latexAssets.ts');
  const { pdfEdits, vectorSheet } = await import('../src/services/latexPdfFigures.ts');
  const { latexPdf } = await import('./fixtures/latexPdf.ts');
  const { getDocument, OPS } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const source = String.raw`\documentclass{article}
\graphicspath{{art/}}
\begin{document}
\input{part}
\end{document}`;
  const part = String.raw`\begin{figure}[h]
\centering
\includegraphics[width=.4\linewidth, page = {2},angle=90]{plot}
\caption{A}\label{fig:plot}
\end{figure}

\includegraphics{plot.pdf}`.replaceAll('\n', '\r\n');
  const files = [{ name: 'paper/main.tex', source }, { name: 'paper/part.tex', source: part }];
  const name = 'paper/art/plot.pdf';
  const from = (s: string) => new TextEncoder().encode(s);
  const asset = latexAsset(name, from(latexPdf('1 0 0 rg 10 5 80 40 re f', '0 0 1 rg 20 30 90 40 re f')));
  const assets = [asset, latexAsset('paper/omi-figure-1.pdf', from(latexPdf('')))];
  const picture = (color: string) => 'data:image/svg+xml;base64,' + btoa(
    '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120" viewBox="0 0 160 120"><path transform="matrix(1 0 0 1 4 5)" fill="' +
    color + '" d="M 0 0 L 10 0 C 15 0 25 15 30 5 Z"/></svg>');
  const pdfPages = [1, 2].map(page => ({ name, count: 2, page, width: 120, height: 90, src: picture(page === 1 ? '#ff0000' : '#0000ff') }));
  const doc = texSchema.node('doc', null, [texSchema.node('paragraph', { omiBlockId: 'original' })]);
  const base = projectLatex(doc);
  const review = importLatexProject(base, files, files[0]!.name, { assets, pdfPages });
  assert.deepEqual(importLatexProject(base, files, files[0]!.name, { assets }).pdfRequests, [{ name, page: 2 }, { name, page: 1 }]);
  assert.deepEqual(review.issues, []);
  const imported = latexTransaction(EditorState.create({ doc }), base, review.plan)!.doc;
  const index = imported.childCount - 1;
  const state = EditorState.create({ doc: imported });
  const linked = projectLatex(imported);
  const links = linkedPdfFigures(linked, index);
  assert.deepEqual(links.map(l => l.info.page), [2, 1]);
  const manuscript = createTestManuscript();
  manuscript.sections = projectContinuousManuscriptDocument(imported.toJSON(), []);
  const snapshot = extractManuscriptState(manuscript);
  const archive = await buildOmiContainer({ ...snapshot, ...createInitialVersioningEnvelope(snapshot,
    { summary: 'PDF figures', timestamp: snapshot.updatedAt, completeness: 'complete' }) });
  assert.ok(archive.validForExport, JSON.stringify(archive.diagnostics));
  const parsed = await inspectOmiContainer(archive.bytes);
  assert.ok(parsed.validForImport, JSON.stringify(parsed.diagnostics));
  const restored = projectLatex(texSchema.nodeFromJSON(buildContinuousManuscriptDocument(parsed.manuscript!.sections)));
  assert.deepEqual(exportLatexPackage(restored, index, false), { files, assets });
  assert.deepEqual(exportLatexPackage(linked, index, false), { files, assets });
  const select = replaceLatexAsset(state, linked, index, asset, pdfPages, { id: links[1]!.id, page: 2 });
  const selected = projectLatex(select.doc);
  assert.equal(exportLatexPackage(selected, index, false).files[1]!.source, part.replace('graphics{', 'graphics[page=2]{'));
  assert.deepEqual(exportLatexPackage(selected, index, true), { files, assets });
  const replacement = latexAsset(name, from(latexPdf('', '')));
  assert.throws(() => replaceLatexAsset(state, linked, index, replacement, [pdfPages[0]!]));
  const replaced = replaceLatexAsset(state, linked, index, replacement, pdfPages.map(p => ({ ...p, src: picture('#112233') })));
  assert.deepEqual(exportLatexPackage(projectLatex(replaced.doc), index, false).assets, [replacement, assets[1]]);
  assert.deepEqual(exportLatexPackage(projectLatex(replaced.doc), index, true), { files, assets });
  const first = linked.blocks[1]!;
  const setVisual = (changes: object) => projectLatex(state.tr.setNodeMarkup(first.pos, undefined,
    { ...first.node.attrs, omiVisual: { ...first.node.attrs.omiVisual, ...changes } }).doc);
  assert.equal(exportLatexPackage(setVisual({ caption: 'New' }), index, false).files[1]!.source, part.replace('{A}', '{New}'));
  const edited = setVisual({ src: picture('#00ff00'), caption: 'New' });
  assert.throws(() => exportLatexPackage(edited, index, false));
  const edits = await pdfEdits(edited, index, () => false);
  assert.equal(edits.size, 1);
  const output = exportLatexPackage(edited, index, false, edits);
  assert.equal(output.files[1]!.source, part.replace('{2}', '{1}').replace('{plot}', '{omi-figure-2.pdf}').replace('{A}', '{New}'));
  assert.deepEqual(output.assets.slice(0, 2), assets);
  const generated = output.assets[2]!;
  assert.equal(generated.name, 'paper/omi-figure-2.pdf');
  const task = getDocument({ data: assetBytes(generated) });
  try {
    const pdf = await task.promise;
    assert.equal(pdf.numPages, 1);
    const page = await pdf.getPage(1);
    assert.deepEqual(page.view, [0, 0, 120, 90]);
    const ops = await page.getOperatorList();
    assert.ok(ops.fnArray.includes(OPS.constructPath));
    assert.ok(!ops.fnArray.includes(OPS.paintImageXObject));
  } finally { await task.destroy(); }
  assert.throws(() => vectorSheet(from('<svg><script>alert()</script></svg>'), pdfPages[0]!));
  for (const value of ['0', '2,page=1', '\\value{p}', '-1']) {
    assert.throws(() => changePdfReference('\\includegraphics[page=' + value + ']{plot}', 2));
  }
});

test('LaTeX publication strips private metadata even if source visibility is explicitly enabled', async () => {
  const { publicPublicationManuscript } = await import('../src/model/publicationAnnotations.ts');
  const manuscript = createTestManuscript();
  const content = JSON.stringify({type:'doc',content:[{type:'codeBlock',attrs:{language:'latex',omiHideFromPublication:false,omiLatexMap:'PRIVATE-MAP',omiLatexAssets:'PRIVATE-ASSET'},content:[{type:'text',text:'Visible code'}]}]});
  manuscript.sections[0]!.blocks[0]!.content = content;
  for (const preserveHiddenText of [false,true]) {
    const result = JSON.stringify(publicPublicationManuscript(manuscript,{preserveHiddenText}).sections);
    assert.match(result,/Visible code/);
    assert.doesNotMatch(result,/PRIVATE-MAP|PRIVATE-ASSET|omiLatexMap|omiLatexAssets/);
  }
  assert.equal(manuscript.sections[0]!.blocks[0]!.content,content);
});

test('Unified LaTeX sessions preserve physical newlines, file identity and draft isolation', async () => {
  const { updateRaw, codeChanges, codeInput, latexWorkspace } = await import('../src/components/code/latex/workspace.ts');
  const source = '% 📝\r\nBody\nTwo\rLast';
  assert.equal(updateRaw(source, source, '% 📝\nEdited\nTwo\nLast'), '% 📝\r\nEdited\nTwo\rLast');
  assert.equal(updateRaw(source, 'Another', '% 📝\nBody\nTwo\nLast'), source);
  const a = { name: 'main.tex', id: 'm', language: 'latex' as const, source: '\\input{part}\n\\bibliography{refs}' };
  const b = { ...a, name: 'part.tex', id: 'p', source };
  const c = { ...a, name: 'refs.bib', id: 'b', source: '@book{x,title={Title}}' };
  const unused = { ...a, name: 'notes.tex', id: 'u', source: 'Private' };
  const opened = codeInput([b, a, unused, c, { ...a, name: 'analysis.py', id: 'z', language: 'python' }])!;
  assert.deepEqual(opened.input.files.map(f => f.name), ['part.tex', 'main.tex', 'refs.bib']);
  assert.equal(opened.input.main, 'main.tex');
  assert.equal(opened.selected, 'part.tex');
  assert.equal(codeInput([{ ...c, language: 'text' }, a, b])?.input.main, 'main.tex');
  const changed = opened.input.files.map(f => f.name === b.name ? { ...f, source: 'Edited' } : f);
  assert.deepEqual(codeChanges(opened.input.files, changed, opened.ids), [{ id: 'p', before: '% 📝\nBody\nTwo\nLast', after: 'Edited' }]);
  assert.equal(codeChanges(opened.input.files, changed.reverse(), opened.ids), undefined);
  assert.equal(codeInput([a, { ...a, name: 'MAIN.tex' }]), undefined);
  assert.equal(codeInput([{ ...a, name: 'secret.omi.tex' }]), undefined);
  assert.equal(codeInput([{ ...a, source: '% OMI-ARCHIVE/1\n' }]), undefined);
  const doc = texSchema.node('doc', null, [texSchema.node('paragraph')]);
  const session = latexWorkspace(doc, opened.input);
  const part = session('tex/part.tex')!;
  assert.equal(part.block!.textContent, '% 📝\nBody\nTwo\nLast');
  assert.equal(part.workspace!.select('tex/refs.bib')!.block!.textContent, c.source);
  assert.equal(part.workspace!.select('tex/notes.tex'), null);
  assert.equal(part.apply({ kind: 'source', language: 'latex', text: 'Changed' }), false);
  assert.equal(doc.textContent, '');
});

test('LaTeX project conversion keeps source IDs and unrelated code through one undoable change', async () => {
  const { importLatexProject, exportLatexProject } = await import('../src/editor/latexSource.ts');
  const { archivedSources } = await import('../src/components/code/latex/workspace.ts');
  const files = [{ name: 'main.tex', source: '\\input{part}\n' }, { name: 'part.tex', source: '\\section{Heading}\nBody.' }];
  const ids = new Map(files.map((file, i) => [file.name, 'file-' + i]));
  const doc = texSchema.node('doc', null, [...files.map(f => texSchema.node('codeBlock',
    { omiBlockId: ids.get(f.name), omiSourceName: f.name, language: 'latex' }, texSchema.text(f.source))),
    texSchema.node('codeBlock', { omiBlockId: 'other', language: 'python' }, texSchema.text('pass'))]);
  const base = projectLatex(doc);
  const { plan } = importLatexProject(base, files, 'main.tex', { sourceIds: ids });
  const state = EditorState.create({ doc, plugins: [history()] });
  const next = state.apply(latexTransaction(state, base, plan)!);
  assert.equal(next.doc.firstChild!.textContent, 'pass');
  assert.equal(next.doc.content.content.find(node => node.type.name === 'heading')?.attrs.omiSectionNumber, '');
  assert.deepEqual([...archivedSources(next.doc)].sort(), ['file-0', 'file-1']);
  assert.equal(next.doc.content.content.filter(node => node.type.name === 'codeBlock').length, 3);
  assert.deepEqual(exportLatexProject(projectLatex(next.doc), next.doc.childCount - 1, false), files);
  assert.ok(undo(next, tr => assert.ok(tr.doc.eq(doc))));
  assert.throws(() => importLatexProject(base, files, 'main.tex', {
    sourceIds: new Map([['main.tex', 'file-0'], ['part.tex', 'other']]),
  }), LatexError);
});

test('LaTeX snapshots, aliases, generated names and scoped definitions resolve in execution order', async () => {
  const source = String.raw`\def\who{Anna}
\edef\frozen{\who}
\let\copy=\who
\edef\late{\noexpand\who}
\def\who{Judit}
\def\build#1{\expandafter\def\csname entry#1\endcsname##1{\textbf{##1}}}
\begin{document}
\frozen, \copy, \late.

\build{One}

\csname entryOne\endcsname{Archive}.

\begingroup\def\who{Local}\xdef\saved{\who}\who\endgroup, \who, \saved.

\end{document}`;
  const { nodes, issues, linked, rewrite, stats } = await readTexSample(source);
  assert.deepEqual(issues, []);
  assert.ok(stats.runtime > 0);
  assert.deepEqual(nodes.map(n => n.textContent), ['Anna, Anna, Judit.', 'Archive.', 'Local, Judit, Local.']);
  assert.match(linked, /\\textbf\{Archive\}/);
  assert.equal(rewrite(linked.replace('Archive', 'Edited')), source.replace('Archive', 'Edited'));
  assert.throws(() => rewrite(linked.replace('Anna, Anna', 'Other, Anna')), LatexError);
});

test('LaTeX preamble switches and counters work across repeated files without re-running earlier calls on writeback', async () => {
  const files = [{ name: 'main.tex', source: String.raw`\usepackage{mydefs}
\newif\ifdraft
\drafttrue
\ifdraft\def\mode{Draft}\else\def\mode{Final}\fi
\begin{document}
\mode.

\input{part}
\input{part}
\edef\latest{\Roman{entry}}
\stepcounter{entry}
Last \latest, current \alph{entry}.
\end{document}` }, { name: 'mydefs.sty', source: String.raw`\newcounter{entry}
\setcounter{entry}{2}
\newcommand{\itemname}[1]{\stepcounter{entry}\ifnum\value{entry}>3 Later\else First\fi: \textit{#1} (\arabic{entry})}` },
    { name: 'part.tex', source: '\\itemname{Test}' }];
  const { nodes, issues, linked, rewrite } = await projectSample(files);
  assert.deepEqual(issues, []);
  assert.deepEqual(nodes.map(n => n.textContent), ['Draft.', 'First: Test (3)', 'Later: Test (4)', 'Last IV, current e.']);
  assert.deepEqual(rewrite(linked.replaceAll('Test', 'Sample').replace('Last IV', 'Prior IV')),
    [{ ...files[0]!, source: files[0]!.source.replace('Last ', 'Prior ') }, files[1], { name: 'part.tex', source: '\\itemname{Sample}' }]);
  assert.throws(() => rewrite(linked.replace('Test', 'Only once')), LatexError);
  assert.throws(() => rewrite(linked.replace('(3)', '(8)')), LatexError);
});

test('LaTeX discards inactive definitions and rolls back failed expansions without touching literal code', async () => {
  const source = String.raw`\newcounter{entry}
\def\bad{\stepcounter{entry}\input{file}}
\begin{document}
\iftrue\def\active{Yes}\else\def\active{No}\fi
\bad

\ifdefined\active\active\else No\fi

\ifnum\value{page}>4 Hidden\else Unknown\fi

Total \arabic{entry}.
\end{document}`;
  const { nodes, preserved, linked, rewrite } = await readTexSample(source);
  assert.deepEqual(nodes.map(n => n.textContent), ['Yes', 'Total 0.']);
  assert.deepEqual(preserved.map(part => [part.before, part.raw]), [[0, '\\bad'], [1, '\\ifnum\\value{page}>4 Hidden\\else Unknown\\fi']]);
  assert.equal(rewrite(linked.replace('Total', 'Count')), source.replace('Total', 'Count'));
  assert.doesNotMatch(linked, /Hidden|Unknown|\\bad/);
});

test('LaTeX arbitrary environments, unknown inline syntax and opaque files survive native save and a linked edit', async () => {
  const { importLatexProject, exportLatexProject } = await import('../src/editor/latexSource.ts');
  const opaque = '\\begin{custom*}[a={b,c}]\r\n\\begin{tikzpicture}\n\\path (0,0) -- (1,1); % 🖋\r\n\n\\end{tikzpicture}\n\\end{custom*}';
  const inline = 'A \\vendor[opt={a,b}]{outer{inner}\\%} B.';
  const files = [{ name: 'main.tex', source: '\uFEFF% top\r\n\\begin{document}\n\\input{part}\n\\end{document}\r% tail' },
    { name: 'part.tex', source: 'Before.\r\n\r\n' + opaque + '\n\n' + inline + '\r\n\r\nAfter.\r' },
    { name: 'unused.tex', source: '\\catcode\\@=11\r\n\\unknown{untouched}' }];
  const base = projectLatex(texSchema.node('doc', null, [texSchema.node('paragraph')]));
  const review = importLatexProject(base, files, 'main.tex');
  assert.deepEqual(review.preserved.map(p => [p.before, p.name, p.raw]), [[1, 'part.tex', opaque], [1, 'part.tex', inline]]);
  for (const p of review.preserved) assert.equal(files[1]!.source.slice(p.from, p.to), p.raw);
  const doc = latexTransaction(EditorState.create({ doc: base.doc }), base, review.plan)!.doc;
  const state = extractManuscriptState(createTestManuscript());
  state.sections = projectContinuousManuscriptDocument(doc.toJSON(), []);
  const pkg = await buildOmiContainer({ ...state, ...createInitialVersioningEnvelope(state,
    { summary: 'Retained source', timestamp: state.updatedAt, completeness: 'complete' }) });
  const parsed = await inspectOmiContainer(pkg.bytes);
  assert.ok(parsed.validForImport, JSON.stringify(parsed.diagnostics));
  const reopened = texSchema.nodeFromJSON(buildContinuousManuscriptDocument(parsed.manuscript!.sections));
  const view = projectLatex(reopened);
  assert.doesNotMatch(view.source, /vendor|tikzpicture|catcode/);
  const index = reopened.childCount - 1;
  assert.deepEqual(exportLatexProject(view, index, false), files);
  const changes = planLatex(view, view.source.replace('Before.', 'First.').replace('After.', 'Last.'));
  const edited = projectLatex(latexTransaction(EditorState.create({ doc: reopened }), view, changes)!.doc);
  assert.deepEqual(exportLatexProject(edited, index, false), [files[0],
    { ...files[1]!, source: files[1]!.source.replace('Before.', 'First.').replace('After.', 'Last.') }, files[2]]);
  assert.deepEqual(exportLatexProject(edited, index, true), files);
});

test('LaTeX retains arbitrary source slices at the analysis limit and rejects overlapping bindings', async () => {
  const { latexSlices } = await import('../src/editor/latexPreservation.ts');
  const raw = '\uFEFF\\def\\deep{hidden}\r\n'.repeat(1025);
  const { preserved, nodes } = await readTexSample(raw);
  assert.equal(nodes.length, 0);
  assert.equal(preserved[0]!.raw, raw);
  assert.deepEqual(latexSlices(raw, []), [{ raw }]);
  assert.throws(() => latexSlices(raw, [{ from: 1, to: 8 }, { from: 6, to: 22 }]));
  assert.throws(() => latexSlices(raw, [{ from: 1, to: raw.length + 1 }]));
});

test('LaTeX literal listings keep language, options, comments and mixed line endings through an edit', async () => {
  for (const [name, options] of [['minted', '[linenos]{python}'], ['lstlisting', '[caption={a,b}]'], ['verbatim*', '']] as const) {
    const source = '\\def\\unsafe{Changed}\r\n\\begin{' + name + '}' + options + '\r\n% \\unsafe\nprint(1)\r\n  \\end{' + name + '}\n';
    const { nodes, linked, issues, rewrite } = await readTexSample(source);
    assert.deepEqual(issues, []);
    assert.deepEqual(nodes.map(n => [n.type.name, n.textContent]), [['codeBlock', '% \\unsafe\nprint(1)']]);
    assert.equal(rewrite(linked.replace('print(1)', 'print(2)')), source.replace('print(1)', 'print(2)'));
    assert.throws(() => rewrite(linked.replace('print(1)', '\\end{' + name + '}')), /delimiter|protected/);
  }
});

test('LaTeX local groups, preamble generators and numeric csnames retain their scope and source bytes', async () => {
  const source = String.raw`\newcounter{row}
\def\build#1{\expandafter\def\csname label\arabic{row}\endcsname{#1}}
\build{Created}
\def\person{Outer}
\begin{document}
{\def\person{Inner}\person} and \person.

\begingroup
\def\person{Local}
\person
\endgroup

Row \csname label0\endcsname: \ifodd\value{row}odd\else even\fi.
\end{document}`;
  const { nodes, issues, linked, rewrite } = await readTexSample(source);
  assert.deepEqual(issues, []);
  assert.deepEqual(nodes.map(n => n.textContent), ['Inner and Outer.', 'Local', 'Row Created: even.']);
  assert.equal(rewrite(linked.replace('Row Created', 'Item Created')), source.replace('Row ', 'Item '));
});

test('LaTeX runtime observation follows complete alias arguments and skips an unknown signature', async () => {
  const { latexSites, suggestedMacros } = await import('../src/editor/latexObservation.ts');
  const files = [{ name: 'main.tex', source: String.raw`\newcommand{\nextitem}[1]{\stepcounter{item}#1}
\let\copy=\nextitem
\let\unknown=\packageMacro
\begin{document}
\copy {A}. \unknown{B}.
\end{document}` }];
  assert.ok(suggestedMacros(files).includes('copy'));
  assert.deepEqual(latexSites(files, ['copy', 'unknown']).map(s => s.call), ['\\copy {A}']);
});

test('LaTeX project analysis overflow keeps every accepted file without trusting a partial graph', async () => {
  const files = [{ name: 'main.tex', source: '\\input{part}\n'.repeat(520) },
    { name: 'part.tex', source: '\\newcommand{\\foo}{Bar}\n\\foo\n' }, { name: 'extra.bib', source: '% Unused\r\n' }];
  const { nodes, dependencies, preserved } = await projectSample(files);
  assert.deepEqual(nodes, []);
  assert.equal(dependencies[0]?.reason, 'limit');
  assert.deepEqual(preserved.map(part => ({ name: part.name, source: part.raw })), files);
  await assert.rejects(() => projectSample([...files, { name: '../unsafe.tex', source: 'Bad' }]));
});

test('LaTeX measured output overrides text while subsequent unmeasured calls see one counter increment', async () => {
  const { importLatexProject, exportLatexProject } = await import('../src/editor/latexSource.ts');
  const source = '\\newcounter{row}\r\n\\def\\entry{\\stepcounter{row}\\arabic{row}}\r\n' +
    '\\begin{document}\r\nValue \\entry.\r\n\r\nNext \\entry.\r\n\\end{document}';
  const base = projectLatex(texSchema.node('doc', null, [texSchema.node('paragraph')]));
  const files = [{ name: 'main.tex', source }];
  const review = importLatexProject(base, files, 'main.tex', { observations: [
    { name: 'main.tex', from: source.lastIndexOf('\\entry.', source.indexOf('Next')), call: '\\entry', value: 'I' },
  ] });
  assert.deepEqual(review.nodes.map(node => node.textContent), ['Value I.', 'Next 2.']);
  const doc = latexTransaction(EditorState.create({ doc: base.doc }), base, review.plan)!.doc;
  const view = projectLatex(doc);
  const plan = planLatex(view, view.source.replace('Next 2.', 'Following 2.'));
  const edited = latexTransaction(EditorState.create({ doc }), view, plan)!.doc;
  assert.equal(exportLatexProject(projectLatex(edited), edited.childCount - 1, false)[0]!.source, source.replace('Next ', 'Following '));
});

test('LaTeX environment-local declarations expire while global definitions persist', async () => {
  const { nodes, issues } = await readTexSample(String.raw`\def\who{Outer}
\begin{document}
\begin{quote}\def\who{Inside}\gdef\saved{Saved}\who\end{quote}
\who, \saved.
\end{document}`);
  assert.deepEqual(issues, []);
  assert.deepEqual(nodes.map(n => n.textContent), ['Inside', 'Outer, Saved.']);
});

test('LaTeX preflight locates source-only regions in older projects, distinguishes DOCX and fails closed on damaged bindings', async () => {
  const { importLatexProject } = await import('../src/editor/latexSource.ts');
  const { latexPreflight, forDestination } = await import('../src/editor/latexPreflight.ts');
  const base = projectLatex(texSchema.node('doc', null, [texSchema.node('paragraph')]));
  const files = [{ name: 'main.tex', source: '\\documentclass{article}\n\\begin{document}\n\\input{part}\n\\input{missing}\n\\end{document}' },
    { name: 'part.tex', source: '% private\r\nHello.\r\n\r\n\\vendor{Secret}\r\n\r\n\\[x^2\\]\r\n' }];
  const review = importLatexProject(base, files, 'main.tex');
  const doc = latexTransaction(EditorState.create({ doc: base.doc }), base, review.plan)!.doc;
  const sections = projectContinuousManuscriptDocument(doc.toJSON(), []);
  const report = latexPreflight(sections);
  assert.deepEqual(report.filter(row => row.reason === 'retained'), [{ file: 'part.tex', line: 4, reason: 'retained' }]);
  assert.ok(report.some(row => row.reason === 'dependency' && row.file === 'main.tex'));
  assert.ok(forDestination(report, 'docx').some(row => row.reason === 'wordEquation'));
  assert.deepEqual(forDestination(report), report);
  const { ExportExchangeSession } = await import('../src/services/exchangeSession.ts');
  const source = { sections } as Parameters<ExportExchangeSession['reviewLatexPreflight']>[0];
  const unknown = await ExportExchangeSession.reviewPublicationLatex(sections, undefined, rows => {
    assert.ok(rows.some(row => row.reason === 'wordEquation')); return true;
  }, () => true);
  assert.ok(unknown.accepted);
  const job = await ExportExchangeSession.begin('docx', JSON.stringify(source));
  assert.equal(await job.reviewLatexPreflight(source, () => false, () => true), false);
  const cancelled = job.cancel();
  assert.equal(cancelled.status, 'cancelled');
  assert.ok(cancelled.events.some(event => event.code === 'LATEX_PREFLIGHT_DECLINED'));
  assert.doesNotMatch(JSON.stringify(cancelled), /part\.tex|Secret|private/);
  await assert.rejects(job.inspectArtifact(new Blob(['any'])), /EXPORT_SESSION_CLOSED/);
  let current = true;
  const stale = await ExportExchangeSession.reviewPublicationLatex(sections, 'pdf', () => {
    current = false; return true;
  }, () => current);
  assert.equal(stale.accepted, false);
  assert.equal(stale.changed, true);
  const mutated = structuredClone(source);
  const changedJob = await ExportExchangeSession.begin('pdf', JSON.stringify(mutated));
  assert.equal(await changedJob.reviewLatexPreflight(mutated, () => {
    mutated.sections[0].title += ' changed'; return true;
  }, () => true), false);
  assert.ok(changedJob.cancel().events.some(event => event.code === 'LATEX_PREFLIGHT_SOURCE_CHANGED'));
  const confirmed = await ExportExchangeSession.begin('pdf', JSON.stringify(source));
  assert.equal(await confirmed.reviewLatexPreflight(source, () => true, () => true), true);
  await confirmed.inspectArtifact(new Blob(['%PDF-1.7\n%%EOF']));
  const delivered = await confirmed.deliverArtifact(() => ({ saved: true }));
  assert.ok(delivered.report.events.some(event => event.code === 'LATEX_PREFLIGHT_RETAINED'));
  assert.doesNotMatch(JSON.stringify(delivered.report), /part\.tex|Secret|private/);

  for (const format of ['pdf', 'html', 'jats']) assert.equal(forDestination(report, format).length, 2);
  assert.doesNotMatch(JSON.stringify(report), /Secret|private/);
  const damaged = JSON.parse(JSON.stringify(sections).replace('Secret','Damaged'));
  assert.ok(latexPreflight(damaged).some(row => row.reason === 'unverified'));
  const gone = sections.map(section => ({ ...section, blocks: section.blocks.filter(b => b.id !== review.nodes[0]!.attrs.omiBlockId) }));
  assert.ok(latexPreflight(gone).some(row => row.reason === 'missingBlock'));
});

test('LaTeX sync preserves native identities, first import, local edits, CRLF and undo through repeated source edits', async () => {
  const { updateSource, originalFiles, importSource } = await import('../src/editor/latexSource.ts');
  const { planLatexSync } = await import('../src/editor/latexSync.ts');
  const { inspectLatexDraft } = await import('../src/editor/latexDraft.ts');
  const base = projectLatex(texSchema.node('doc', null, [texSchema.node('paragraph', { omiBlockId: 'original' })]));
  const original = 'One.\r\n\r\n\\vendor{private}\r\n\r\nTwo.';
  const edit = importSource(base, original);
  const imported = projectLatex(latexTransaction(EditorState.create({ doc: base.doc }), base, edit.plan)!.doc);
  const tr = latexTransaction(EditorState.create({ doc: imported.doc }), imported, planLatex(imported, imported.source.replace('One.', 'First.')))!;
  let state = EditorState.create({ doc: tr.doc, plugins: [history()] });
  async function change(source: string) {
    const view = projectLatex(state.doc);
    const index = view.blocks.length - 1;
    const assets: never[] = [];
    const read = (text: string) => inspectLatexDraft(view, { single: true, main: 'main.tex', files: [{ name: 'main.tex', source: text }], assets },
      new AbortController().signal, async () => []);
    const sync = planLatexSync(view, index, await read(updateSource(view, index)), await read(source));
    const operation = latexTransaction(state, view, sync.plan)!;
    state = state.apply(operation);
    assert.equal(latexTransaction(state, view, sync.plan), undefined);
    const saved = projectLatex(texSchema.nodeFromJSON(buildContinuousManuscriptDocument(projectContinuousManuscriptDocument(state.doc.toJSON(), []))));
    assert.equal(originalFiles(saved, saved.blocks.length - 1)[0]!.source, original);
    assert.equal(updateSource(saved, saved.blocks.length - 1), source);
    return sync;
  }
  const next = original.replace('One.', 'First.').replace('Two.', 'Second.').replace('private', 'private2');
  assert.equal((await change(next)).changed, 1);
  assert.equal(state.doc.child(2).attrs.omiBlockId, edit.nodes[1]!.attrs.omiBlockId);
  const previous = state.doc;
  assert.equal((await change(next + '\r\n\r\nThird.')).added, 1);
  assert.equal(state.doc.child(3).textContent, 'Third.');
  undo(state, transaction => { state = state.apply(transaction); });
  assert.ok(state.doc.eq(previous));
  await assert.rejects(change(next.replace('Second.', '\\unknown{Second.}')), /conflict/);
  assert.ok(state.doc.eq(previous));
  assert.equal((await change(next.replace('\r\n\r\nSecond.', ''))).removed, 1);
});

test('LaTeX sync updates semantic macros across files, retains repeated links and rejects root changes', async () => {
  const { exportLatexProject } = await import('../src/editor/latexSource.ts');
  const { planLatexSync } = await import('../src/editor/latexSync.ts');
  const { inspectLatexDraft } = await import('../src/editor/latexDraft.ts');
  const base = projectLatex(texSchema.node('doc', null, [texSchema.node('paragraph')]));
  const input = { single: false, assets: [], main: 'main.tex', files: [
    { name: 'main.tex', source: '\\newcommand{\\who}{Old}\n\\begin{document}\n\\input{part}\n\n\\input{part}\n\\end{document}' },
    { name: 'part.tex', source: 'Name \\who.' }, { name: 'other.tex', source: '% untouched' }] };
  const initial = await inspectLatexDraft(base, input, new AbortController().signal, async () => []);
  const doc = latexTransaction(EditorState.create({ doc: base.doc }), base, initial.data.plan)!.doc;
  const view = projectLatex(doc);
  const index = view.blocks.length - 1;
  const changed = { ...input, files: input.files.map(f => ({ ...f, source: f.source.replace('Old', 'New') })) };
  const review = await inspectLatexDraft(view, changed, new AbortController().signal, async () => []);
  assert.throws(() => planLatexSync(view, index, initial, { ...review, input: { ...changed, main: 'other.tex' } }));
  const plan = planLatexSync(view, index, initial, review);
  assert.equal(plan.changed, 2);
  const next = projectLatex(latexTransaction(EditorState.create({ doc }), view, plan.plan)!.doc);
  assert.equal(next.doc.childCount, doc.childCount);
  assert.equal(next.doc.child(1).textContent, 'Name New.');
  assert.deepEqual(exportLatexProject(next, index, true), input.files);
  assert.deepEqual(exportLatexProject(next, index, false), changed.files);
  const state = extractManuscriptState(createTestManuscript());
  state.sections = projectContinuousManuscriptDocument(next.doc.toJSON(), []);
  const manuscript = { ...state, ...createInitialVersioningEnvelope(state,
    { summary: 'Synchronized source', timestamp: state.updatedAt, completeness: 'complete' }) };
  assert.doesNotMatch(JSON.stringify(publicPublicationManuscript(manuscript).sections), /importedFiles|untouched|omiLatexMap/);
  const pkg = await buildOmiContainer(manuscript);
  const parsed = await inspectOmiContainer(pkg.bytes);
  assert.ok(parsed.validForImport, JSON.stringify(parsed.diagnostics));
  const reopened = projectLatex(texSchema.nodeFromJSON(buildContinuousManuscriptDocument(parsed.manuscript!.sections)));
  assert.deepEqual(exportLatexProject(reopened, index, true), input.files);
  assert.deepEqual(exportLatexProject(reopened, index, false), changed.files);
});

test('LaTeX PDF comparison retains duplicates, signs and reading order and checks real pixel changes', async () => {
  const { compareText, comparePixels, texTokens } = await import('../src/editor/latexComparison.ts');
  const diff = (a: string, b: string) => compareText(texTokens(a), texTokens(b));
  assert.deepEqual(diff('ﬁle é\u00adv\n2026', 'file e\u0301v 2026').missing.sample, []);
  assert.equal(diff('A B A', 'A A B').reordered, true);
  assert.equal(diff('A B A', 'A B').missing.count, 1);
  assert.deepEqual(diff('x + 1', 'x − 1').extra.sample, ['−']);
  assert.deepEqual(diff('x + 1', 'x − 1').missing.sample, ['+']);
  const white = new Uint8ClampedArray(8).fill(255);
  const other = white.slice();
  other[0] = 240; other[4] = 200;
  const pixels = comparePixels(white, other);
  assert.equal(pixels.total, 2);
  assert.equal(pixels.changed, 1);
  assert.equal(pixels.overlay[4], 200);
  assert.throws(() => comparePixels(white, other.subarray(0, 4)));
});

test('LaTeX sync retains existing note IDs when prose changes, refuses silently replacing the note or losing the original', async () => {
  const { updateSource, originalFiles } = await import('../src/editor/latexSource.ts');
  const { planLatexSync } = await import('../src/editor/latexSync.ts');
  const { inspectLatexDraft } = await import('../src/editor/latexDraft.ts');
  const base = projectLatex(texSchema.node('doc', null, [texSchema.node('paragraph')]));
  const input = { single: true, assets: [], main: 'main.tex', files: [{ name: 'main.tex', source: 'Body\\footnote{Author}.' }] };
  const initial = await inspectLatexDraft(base, input, new AbortController().signal, async () => []);
  const doc = latexTransaction(EditorState.create({ doc: base.doc }), base, initial.data.plan)!.doc;
  const notes = initial.data.plan.notes!;
  const view = projectLatex(doc, notes);
  async function draft(source: string) {
    const next = await inspectLatexDraft(view, { ...input, files: [{ name: 'main.tex', source }] },
      new AbortController().signal, async () => []);
    return planLatexSync(view, 2, initial, next);
  }
  await assert.rejects(draft('Body.'), /conflict/);
  await assert.rejects(draft('Body\\footnote{Other}.'), /conflict/);
  const updated = 'Revised\\footnote{Author}.';
  const sync = await draft(updated);
  const revised = latexTransaction(EditorState.create({ doc }), view, sync.plan)!.doc;
  assert.equal(revised.child(1).child(1).attrs.noteId, notes[0]!.id);
  assert.equal(updateSource(projectLatex(revised, notes), 2), updated);
  const invalid = revised.toJSON();
  invalid.content[2].attrs.omiLatexMap = invalid.content[2].attrs.omiLatexMap.replace('Author', 'Changed');
  assert.throws(() => originalFiles(projectLatex(texSchema.nodeFromJSON(invalid), notes), 2));
});

test('large project paging keeps stable file order and includes filtered final pages', async () => {
  const { projectPage } = await import('../src/components/code/projectPage.ts');
  const files = Array.from({ length: 1500 }, (_, i) => ({ name: 'section-' + (i % 3) + '/file-' + i + '.py' }));
  assert.equal(projectPage(files, '', 0).items.length, 80);
  const result = projectPage(files, 'section-2 .py', 99);
  assert.equal(result.total, 500);
  assert.equal(result.pages, 7);
  assert.equal(result.items.length, 20);
  assert.equal(result.items.at(-1)?.name, 'section-2/file-1499.py');
  assert.equal(projectPage(files, 'absent', 4).items.length, 0);
});

test('Jupyter exchange keeps code, Markdown and raw cells while dropping stored output and arbitrary metadata', async () => {
  const { readNotebook, notebookToPython, pythonToNotebook } = await import('../src/components/code/notebook.ts');
  const cells = [{ cell_type: 'code', source: ['x = 41\n', 'x += 1'], outputs: [{ data: { 'text/html': '<script>bad()</script>' } }] },
    { cell_type: 'markdown', source: '# heading\n\nText' },
    { cell_type: 'raw', source: 'raw text\n' },
    { cell_type: 'code', source: 'print(x)\n' }];
  const raw = JSON.stringify({ nbformat: 4, metadata: { kernelspec: { language: 'python', name: 'foreign' } }, cells });
  const clean = readNotebook(raw);
  const python = notebookToPython(clean);
  assert.match(python, /# %% \[markdown\]\n# # heading/);
  assert.doesNotMatch(python, /script|bad\(\)/);
  assert.deepEqual(readNotebook(pythonToNotebook(python)), clean);
  assert.throws(() => readNotebook(raw.replace('"python"', '"julia"')));
  assert.throws(() => notebookToPython([{ cell_type: 'code', source: '# %%\nprint(1)' }]));
});

test('GitHub historical file lookup traverses immutable trees and rejects symlinks', async t => {
  const { github } = await import('../src/integrations/github/client.ts');
  const sha = (c: string) => c.repeat(40);
  const repo = { name: 'owner/repo', id: 1, branch: 'main', branches: ['main'], private: false };
  const file = { name: 'main.py', sha: sha('a'), size: 2, executable: false };
  const listing = { repo, branch: 'main', folder: 'src', head: sha('b'), refId: 'ref', files: [file], folders: [], blocked: [], newFolder: false };
  let mode = '100644';
  const urls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(init.method, 'GET');
    urls.push(url);
    if (url.endsWith('/commits/' + sha('c'))) return Response.json({ sha: sha('c'), tree: { sha: sha('d') } });
    if (url.endsWith('/trees/' + sha('d'))) return Response.json({ sha: sha('d'), truncated: false, tree: [{ path: 'src', type: 'tree', mode: '040000', sha: sha('e') }] });
    if (url.endsWith('/trees/' + sha('e'))) return Response.json({ sha: sha('e'), truncated: false, tree: [{ path: 'main.py', type: 'blob', mode, sha: sha('f'), size: 2 }] });
    if (url.endsWith('/blobs/' + sha('f'))) return Response.json({ sha: sha('f'), encoding: 'base64', size: 2, content: btoa('42') });
    throw Error('Unexpected request');
  });
  const api = github('', new AbortController().signal);
  assert.equal(new TextDecoder().decode(await api.readRevision(listing, file, sha('c'))), '42');
  assert.equal(urls.length, 4);
  mode = '120000';
  await assert.rejects(() => api.readRevision(listing, file, sha('c')));
  assert.equal(urls.length, 7);
});

import { apiDocumentation, apiFile, documentationFile, evidenceFile, linkStatus, readDocumentation, releaseSnapshot, releaseZip, reviewLink, sourceOffset, testDocumentation, testSnapshot } from '../src/components/code/documentation.ts';
const docUnit = (name: string, language: SourceUnit['language'], source: string): SourceUnit => ({ id: name, name, language, source });
const docFixture = () => [
  docUnit('README.md', 'markdown', '# Add\n```javascript omi-test\nconsole.log(2 + 3)\n```\n```omi-output\n5\n```\n'),
  docUnit('add.ts', 'typescript', 'export function add(a: number, b: number) { return a + b; }'),
  docUnit('test.js', 'javascript', 'console.log(5)'),
  docUnit('unit.test.json', 'json', '[{"name":"add","entry":"test.js","expected":"5"}]'),
];
const docManifest = (files: SourceUnit[]) => reviewLink(files, readDocumentation(files), { doc: 'README.md', source: 'add.ts', symbol: JSON.stringify(['function','add']) });

test('versioned documentation links track declaration and both reviewed texts, not offsets', () => {
  const files = docFixture();
  const manifest = docManifest(files);
  const link = manifest.links[0]!;
  assert.equal(linkStatus(files, link), 'current');
  assert.equal(sourceOffset(files[1]!, link.symbol), files[1]!.source.indexOf('add'));
  const saved = [...files, docUnit(documentationFile, 'json', JSON.stringify(manifest))];
  assert.deepEqual(readDocumentation(saved), manifest);
  assert.equal(linkStatus([{ ...files[0]!, source: '# updated' }, ...files.slice(1)], link), 'changed');
  assert.equal(linkStatus([files[0]!, { ...files[1]!, source: 'export function different() {}' }, ...files.slice(2)], link), 'ambiguous');
  assert.equal(linkStatus([files[0]!, ...files.slice(2)], link), 'missing');
  assert.equal(linkStatus([...files, { ...files[1]!, name: 'ADD.ts' }], link), 'missing');
  assert.throws(() => readDocumentation([...saved, docUnit('OMI.documentation.json', 'json', '{}')]));
  assert.throws(() => reviewLink(files, manifest, { doc:'README.md', source:'add.ts', symbol:'invented' }));
});

test('API declaration index is deterministic, syntax-based and fails on partial files', () => {
  const files = docFixture();
  const api = apiDocumentation(files);
  assert.match(api, /add \(line 1\)/);
  assert.match(api, /SHA-256: [a-f0-9]{64}/);
  assert.equal(api, apiDocumentation([...files].reverse()));
  assert.notEqual(api, apiDocumentation(files.map(f => f.name === 'add.ts' ? { ...f, source: f.source + '\nexport class More {}' } : f)));
  assert.throws(() => apiDocumentation([docUnit('bad.ts', 'typescript', 'function broken(')]));
  assert.doesNotMatch(apiDocumentation([docUnit('comment.ts','typescript','// function ghost() {}\nconst word = "class Ghost {}";')]), /ghost \(line/);
});

test('only marked documentation examples execute and expected output is compared', async () => {
  const files = docFixture();
  files[0]!.source += '\n````markdown\n```javascript omi-test\nthrow Error("not executed")\n```\n````\n```js\nthrow Error("not executed")\n```\n';
  const executions: string[] = [];
  const evidence = await testDocumentation(files, new AbortController().signal, async project => {
    executions.push(project[0]!.source);
    return { status: 'done', output: '5\n' };
  });
  assert.equal(executions.length, 2);
  assert.ok(executions.every(source => !source.includes('not executed')));
  assert.deepEqual(evidence.rows.map(row => row.status), ['pass', 'pass']);
  assert.equal(evidence.digest, testSnapshot(files).digest);
  const fail = await testDocumentation(files, new AbortController().signal, async () => ({ status: 'done', output: 'bad' }));
  assert.deepEqual(fail.rows.map(row => row.status), ['mismatch', 'mismatch']);
  await assert.rejects(testDocumentation([docUnit('bad.md','markdown','```python omi-test\nprint(1)\n```')], new AbortController().signal, async () => {
    throw Error('Must not execute');
  }), /Missing example expected output/);
  const cancel = new AbortController();
  cancel.abort();
  await assert.rejects(testDocumentation(files,cancel.signal,async () => { throw Error('Must not execute'); }), { name: 'AbortError' });
});

test('coordinated release requires exact reviewed docs and current successful tests and contains matching bytes', async () => {
  const files = docFixture();
  const manifest = docManifest(files);
  files.push(docUnit(documentationFile, 'json', JSON.stringify(manifest)), docUnit(apiFile, 'markdown', apiDocumentation(files)));
  const evidence = await testDocumentation(files,new AbortController().signal,async () => ({ status:'done',output:'5' }));
  const entries = releaseSnapshot(files, manifest, '1.2.3', evidence);
  const decoder = new TextDecoder();
  const descriptor = JSON.parse(decoder.decode(entries.find(e => e.name === 'omi-release.json')!.bytes));
  assert.equal(descriptor.version, '1.2.3');
  assert.equal(descriptor.snapshot, evidence.digest);
  assert.ok(entries.some(e => e.name === evidenceFile));
  assert.ok(entries.some(e => e.name === 'README.md'));
  assert.ok(entries.some(e => e.name === 'add.ts'));
  assert.equal(new DataView(releaseZip(entries).buffer).getUint32(0,true),0x04034b50);
  assert.throws(() => releaseSnapshot(files,manifest,'../invalid',evidence));
  assert.throws(() => releaseSnapshot(files.map(f => f.name === 'test.js' ? {...f,source:'console.log(7)'} : f),manifest,'1.2.3',evidence));
  assert.throws(() => releaseSnapshot(files.map(f => f.name === apiFile ? {...f,source:'old'} : f),manifest,'1.2.3',evidence));
  assert.throws(() => releaseSnapshot(files,manifest,'1.2.3',{...evidence,rows:[]}));
  assert.throws(() => releaseSnapshot(files,manifest,'1.2.3',{...evidence,rows:evidence.rows.map(r => ({...r,status:'failed'}))}));
  assert.throws(() => testSnapshot([...files,docUnit('private.omi.tex','latex','private')]));
});

import { nativeParagraphs, nativeDocumentationFile } from '../src/components/code/nativeDocumentation.ts';
import { analyzeApi } from '../src/components/code/apiSymbols.ts';
import { createHash } from 'node:crypto';

test('native manuscript links survive movement, invalidate rich content edits, and bind release evidence', async () => {
  const richSchema = new Schema({ nodes: {
    doc:{content:'block+'}, paragraph:{group:'block',content:'inline*',attrs:{omiBlockId:{default:null}}},
    text:{group:'inline'},
  }, marks:{ strong:{} } });
  const first = richSchema.node('paragraph',{omiBlockId:'p1'},richSchema.text('Algorithm notes'));
  const other = richSchema.node('paragraph',{omiBlockId:'p2'},richSchema.text('Unrelated'));
  const native = nativeParagraphs(richSchema.node('doc',null,[first,other]));
  const files = docFixture();
  const manifest = reviewLink(files,readDocumentation(files),{kind:'paragraph',doc:'p1',source:'add.ts',symbol:'["function","add"]'},native);
  files.push(docUnit(documentationFile,'json',JSON.stringify(manifest)));
  assert.deepEqual(readDocumentation(files),manifest);
  assert.equal(linkStatus(files,manifest.links[0]!,native),'current');
  const reordered = nativeParagraphs(richSchema.node('doc',null,[other,first]));
  assert.equal(linkStatus(files,manifest.links[0]!,reordered),'current');
  assert.equal(testSnapshot(files,native).digest,testSnapshot(files,reordered).digest);
  const formatted = richSchema.node('paragraph',{omiBlockId:'p1'},richSchema.text('Algorithm notes',[richSchema.mark('strong')]));
  const changed = nativeParagraphs(richSchema.node('doc',null,[formatted,other]));
  assert.equal(linkStatus(files,manifest.links[0]!,changed),'changed');
  assert.notEqual(testSnapshot(files,native).digest,testSnapshot(files,changed).digest);
  const duplicate = nativeParagraphs(richSchema.node('doc',null,[first,first]));
  assert.equal(linkStatus(files,manifest.links[0]!,duplicate),'missing');
  assert.throws(()=>testSnapshot(files,duplicate));
  const evidence = await testDocumentation(files,new AbortController().signal,async()=>({status:'done',output:'5'}),native);
  const entries = releaseSnapshot(files,manifest,'2.1.0',evidence,native);
  const bundle = JSON.parse(new TextDecoder().decode(entries.find(e=>e.name===nativeDocumentationFile)!.bytes));
  assert.deepEqual(bundle.paragraphs.map((p:{id:string})=>p.id),['p1']);
  assert.equal(bundle.paragraphs[0].text,'Algorithm notes');
  assert.equal(bundle.paragraphs[0].sha256,native[0]!.digest);
  assert.throws(()=>releaseSnapshot(files,manifest,'2.1.0',evidence,changed));
});

test('API documentation covers every declared Studio editor mode and classifies lexical coverage', () => {
  const fixtures: Record<string,[string,string]> = {
    python:['def add(x: int) -> int:\n    """Add docs."""\n    return x','add'],
    javascript:['/** Add docs */\nexport function add(x) { return x; }','add'],
    typescript:['export interface Shape { size: number; }\nexport function add(x:number):number {return x;}','add'],
    jsx:['export function Add(){return <div/>}','Add'],tsx:['export function Add(): JSX.Element{return <div/>}','Add'],
    c:['int add(int x) {return x;}','add'],cpp:['struct Foo {int get() {return 1;}};','Foo.get'],
    java:['public class Foo { public int add(int x) {return x;} }','Foo.add'],go:['package foo\nfunc Add(x int) int {return x}','Add'],
    rust:['pub fn add(x:i32)->i32 {x}','add'],php:['<?php function add(int $x):int{return $x;}','add'],
    csharp:['public class Foo { public int Add(int x) { return x; } }','Add'],
    r:['add <- function(x) x+1','add'],julia:['function add(x)\n x+1\nend','add'],lua:['function add(x) return x end','add'],
    ruby:['def add(x)\n x\nend','add'],shell:['add() { echo hi; }','add'],powershell:['function Add { param($x) };','Add'],
    sql:['CREATE TABLE sample (id int);','sample'],latex:['\\newcommand{\\test}[1]{#1}','\\test'],css:['.foo { color: red; }','.foo'],
    html:['<div id="foo"></div>','div'],xml:['<root><item/></root>','root.item'],json:['{"name":"foo"}','"name"'],yaml:['name: foo','name'],
    markdown:['# heading','# heading'],text:['plain',''],
  };
  assert.deepEqual(Object.keys(fixtures).sort(),[...codeLanguages].sort());
  const files = codeLanguages.map(language=>{
    const [source,name] = fixtures[language]!;
    const file = docUnit('example.'+languages[language][0],language,source);
    const result = analyzeApi(file);
    assert.equal(result.partial,false,language);
    if(name) assert.ok(result.entries.some(entry=>entry.name===name),language);
    else assert.equal(result.entries.length,0);
    return file;
  });
  assert.equal(analyzeApi(files.find(f=>f.language==='r')!).coverage,'lexical');
  assert.equal(analyzeApi(files.find(f=>f.language==='python')!).entries[0]?.documentation,'Add docs.');
  const js = analyzeApi(files.find(f=>f.language==='javascript')!).entries[0]!;
  assert.match(js.signature,/export function add/);
  assert.equal(js.documentation,'Add docs');
  assert.equal(js.parameters,'(x)');
  const ts=analyzeApi(files.find(f=>f.language==='typescript')!).entries.find(e=>e.name==='add')!;
  assert.equal(ts.parameters,'(x:number)'); assert.equal(ts.result,'number');
  assert.ok(!analyzeApi(docUnit('demo.rb','ruby','# def ghost()\ntext = "def ghost()"\ndef real(x)\n x\nend')).entries.some(e=>e.name==='ghost'));
  const api = apiDocumentation(files);
  for(const file of files.filter(f=>!['text','markdown'].includes(f.language))) assert.ok(api.includes(file.name),file.language);
  assert.match(api,/Coverage: lexical/);
  const overloaded=docUnit('overloads.ts','typescript','export function pick(x:string):string;\nexport function pick(x:number):number;');
  const declarations=analyzeApi(overloaded).entries;
  assert.equal(declarations.length,2);
  assert.notEqual(declarations[0]!.key,declarations[1]!.key);
  assert.equal(sourceOffset(overloaded,declarations[0]!.key),declarations[0]!.offset);
});

test('remote coordinated release verifies an exact orphan tree, requires a new tag and explicit publication', async t => {
  const files=docFixture(), manifest=docManifest(files);
  files.push(docUnit(documentationFile,'json',JSON.stringify(manifest)));
  const evidence=await testDocumentation(files,new AbortController().signal,async()=>({status:'done',output:'5'}));
  const entries=releaseSnapshot(files,manifest,'2.1.0',evidence);
  const repo={...ghRepo,private:false}, tree='a'.repeat(40), commit='b'.repeat(40);
  const calls:string[]=[];let tag:string|undefined, published=false, corrupt=false;
  let remoteDraft: Record<string,unknown> | undefined;
  const response=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status});
  const blobHash=(bytes:Uint8Array)=>createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
  t.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
    assert.ok(url.startsWith('https://api.github.com/'));
    assert.equal(init.redirect,'error');
    const path=new URL(url).pathname.replace('/repos/'+repo.name,'');
    const method=String(init.method);
    calls.push(method+' '+path);
    const data=init.body?JSON.parse(String(init.body)):undefined;
    if(path==='') return response({id:repo.id,private:repo.private,full_name:repo.name});
    if(path==='/git/ref/tags/omi-v2.1.0') return tag?response({ref:'refs/tags/omi-v2.1.0',object:{type:'commit',sha:tag}}):response({},404);
    if(path==='/git/trees' && method==='POST'){
      assert.ok(!('base_tree' in data)); assert.deepEqual(data.tree.map((row:{path:string})=>row.path),entries.map(e=>e.name));return response({sha:tree});
    }
    if(path==='/git/trees/'+tree)return response({sha:tree,truncated:false,tree:entries.map((e,i)=>({path:e.name,mode:'100644',type:'blob',sha:corrupt&&i===0?'c'.repeat(40):blobHash(e.bytes)}))});
    if(path==='/git/commits'){assert.deepEqual(data.parents,[]);return response({sha:commit,tree:{sha:tree},parents:[]});}
    if(path==='/releases' && method==='POST'){assert.equal(data.draft,true);assert.equal(data.target_commitish,commit);remoteDraft={...data,id:7,assets:[]};return response(remoteDraft);}
    if(path==='/releases/7' && method==='GET')return response(remoteDraft);
    if(path==='/git/refs'){assert.equal(data.ref,'refs/tags/omi-v2.1.0');assert.equal(data.sha,commit);tag=commit;return response({ref:data.ref,object:{type:'commit',sha:commit}});}
    if(path==='/releases/7'&&method==='PATCH'){assert.equal(tag,commit);assert.equal(data.draft,false);published=true;return response({id:7,draft:false,tag_name:'omi-v2.1.0'});}
    assert.fail(path);
  });
  const api=github('example_12345',new AbortController().signal);
  corrupt=true;
  await assert.rejects(api.prepareCoordinatedRelease(repo,'2.1.0',entries,()=>{}),{code:'unknown'});
  assert.ok(!calls.includes('POST /git/commits'));
  corrupt=false;
  const draft=await api.prepareCoordinatedRelease(repo,'2.1.0',entries,()=>{});
  assert.equal(draft.commit,commit);
  assert.equal(tag,undefined);assert.equal(published,false);
  await assert.rejects(api.publishCoordinatedRelease(draft,()=>{throw new GitHubError('stale');}),{code:'stale'});
  assert.equal(tag,undefined);
  tag='e'.repeat(40);
  await assert.rejects(api.publishCoordinatedRelease(draft,()=>{}),{code:'changed'});
  tag=undefined;
  const url=await api.publishCoordinatedRelease(draft,()=>{});
  assert.equal(url,'https://github.com/'+repo.name+'/releases/tag/omi-v2.1.0');
  assert.ok(published);
  assert.ok(calls.every(call=>!call.includes('/heads/')));
});

test('remote release rejects tampered content and public native paragraph export before any request', async t => {
  const files=docFixture(), native=nativeParagraphs(schema.node('doc',null,[schema.node('paragraph',{omiBlockId:'private-p'},schema.text('Private paragraph'))]));
  const manifest=reviewLink(files,readDocumentation(files),{kind:'paragraph',doc:'private-p',source:'add.ts',symbol:''},native);
  files.push(docUnit(documentationFile,'json',JSON.stringify(manifest)));
  const evidence=await testDocumentation(files,new AbortController().signal,async()=>({status:'done',output:'5'}),native);
  const entries=releaseSnapshot(files,manifest,'2.1.0',evidence,native);
  const fetch=t.mock.method(globalThis,'fetch',()=>assert.fail('Must not contact GitHub'));
  const api=github('example_12345',new AbortController().signal);
  await assert.rejects(api.prepareCoordinatedRelease({...ghRepo,private:false},'2.1.0',entries,()=>{}),{code:'denied'});
  await assert.rejects(api.prepareCoordinatedRelease({...ghRepo,private:true},'2.1.0',entries.map((e,i)=>i===0?{...e,bytes:new TextEncoder().encode('changed')}:e),()=>{}),{code:'invalid'});
  assert.equal(fetch.mock.callCount(),0);
});

test('native paragraph documentation link and reviewed hash survive the OMI archive round trip', async () => {
  const block = schema.node('paragraph',{omiBlockId:'native-doc',omiSectionId:'section'},schema.text('Native technical explanation'));
  const code = schema.node('codeBlock',{omiBlockId:'code',omiSectionId:'section',omiSourceName:'add.ts',language:'typescript',omiHideFromPublication:true},schema.text('export function add(x: number) { return x+1; }'));
  const doc = schema.node('doc',null,[block,code]);
  const files = [docUnit('add.ts','typescript',code.textContent)];
  const manifest = reviewLink(files,readDocumentation(files),{kind:'paragraph',doc:'native-doc',source:'add.ts',symbol:'["function","add"]'},nativeParagraphs(doc));
  const state = EditorState.create({doc});
  const inserted = state.apply(codeTransaction(state,{kind:'source',appendId:'links',text:JSON.stringify(manifest),language:'json',sourceName:documentationFile,hideFromPublication:true},undefined,true)!);
  const manuscript=createTestManuscript();
  manuscript.sections=projectContinuousManuscriptDocument(inserted.doc.toJSON(),[]);
  const snapshot=extractManuscriptState(manuscript);
  const envelope=createInitialVersioningEnvelope(snapshot,{summary:'Native documentation',timestamp:snapshot.updatedAt,completeness:'complete'});
  const archive=await buildOmiContainer({...snapshot,...envelope});
  assert.equal(archive.validForExport,true,JSON.stringify(archive.diagnostics));
  const imported=await inspectOmiContainer(archive.bytes);
  assert.equal(imported.validForImport,true,JSON.stringify(imported.diagnostics));
  const restored=schema.nodeFromJSON(buildContinuousManuscriptDocument(imported.manuscript!.sections));
  assert.equal(nativeParagraphs(restored)[0]?.id,'native-doc');
  const sources = restored.children.filter(node=>node.type.name==='codeBlock').map(node=>docUnit(node.attrs.omiSourceName,node.attrs.language,node.textContent));
  assert.equal(linkStatus(sources,readDocumentation(sources).links[0]!,nativeParagraphs(restored)),'current');
});

test('API projection covers generated, reflected or deferred sites in all 19 executable modes and TeX', async () => {
  const fixtures = {
    javascript:["const name='add'; Object.defineProperty(exports,name+'Row',{value:1});",'exports.addRow'],
    typescript:["class C { ['add'+'Row'](){} }",'C.addRow'],
    jsx:["exports['foo']=()=> <b/>;",'exports.foo'],
    tsx:["Reflect.set(api,'foo',()=> <b/>);",'api.foo'],
    python:["name='add'\nsetattr(API,name+'Row',fn)\nglobals()['calc']=fn",'API.addRow'],
    php:["<?php class_alias('Old','AliasName'); define('FOO',1);",'AliasName'],
    c:['#define MAKE(n) int n##_run(int x) {return x;}\nMAKE(foo)\n','foo_run'],
    cpp:['#define MAKE(n) void run_##n() {}\nMAKE(foo)\n','run_foo'],
    rust:['macro_rules! make { ($n:ident) => { pub fn $n() {} }; }\nmake!(sample);','sample'],
    ruby:['define_method(:calc) { 1 }','calc'], r:["assign(paste0('a','b'), 1)",'ab'],
    julia:['@eval function test(x)\n x\nend','test'], lua:['rawset(M,"test",func)','M.test'],
    shell:["alias testfn='echo ok'",'testfn'], powershell:['Set-Item Function:Write-OMI { }','Write-OMI'],
    csharp:['builder.DefineMethod("Calculate", flags);','Calculate'],
    java:['class X { void f() { cls.getDeclaredMethod("calculate"); } }','calculate'],
    go:['package main\nfunc f() { v.MethodByName("Calculate") }','Calculate'],
    sql:['EXECUTE IMMEDIATE query;',null], latex:['\\expandafter\\def\\csname test\\endcsname{1}','test'],
  };
  const { importLanguages }=await import('../scripts/code-tools/importNames.mjs');
  assert.deepEqual(Object.keys(fixtures).sort(),[...importLanguages,'latex'].sort());
  for(const [language,[source,name]] of Object.entries(fixtures)) {
    const file=docUnit('example.'+languages[language][0],language,source);
    const report=analyzeApi(file);
    assert.ok(!report.partial,language);
    const site=report.sites?.find(item=>name ? item.names.includes(name) : !item.names.length);
    assert.ok(site,language+' '+JSON.stringify(report.sites));
    if(site.kind==='definition') {
      const row=report.entries.find(item=>item.projectedBy && item.name===name);
      assert.ok(row,language);
      assert.equal(sourceOffset(file,row.key),site.from);
    } else assert.ok(!report.entries.some(item=>item.projectedBy),language);
  }
});

test('API projections keep unknown names and alternatives distinct, ignore examples and reject ambiguous bindings',()=>{
  const file=docUnit('demo.js','javascript', [
    '// exports["ghost"]=value;',
    'const note = "exports[fake]=value";',
    'const regex = /exports[regex]=x/;',
    'const key = flag ? "alpha" : "beta";',
    'Reflect.set(api,key,value);',
    'Object.defineProperty(api,readName(),{});',
    'exports["done"]=value;',
    'exports["done"]=other;',
  ].join('\n'));
  const report=analyzeApi(file);
  assert.deepEqual(report.sites?.map(site=>site.names),[['api.alpha','api.beta'],[],['exports.done'],['exports.done']]);
  assert.equal(sourceOffset(file,report.entries.find(e=>e.projectedBy)!.key),undefined);
  const api=apiDocumentation([file]);
  assert.match(api,/\[runtime\] Object\.defineProperty/);
  assert.match(api,/\[possible\] Reflect\.set → api\.alpha/);
  assert.match(api,/^ {2}- .*ghost/m); // The preceding documentation comment survives.
  assert.doesNotMatch(api,/^- .*ghost|regex\]=x|api\.readName/m);
  assert.throws(()=>apiDocumentation([docUnit('large.js','javascript','exports.x=1;\n'.repeat(257))]));
  const py=docUnit('test.py','python',"key='old'\nkey=read()\nsetattr(API,key,fn)\nglobals()['x']=value");
  assert.deepEqual(analyzeApi(py).sites?.map(site=>site.names),[[],['x']]);
  assert.ok(!analyzeApi(py).entries.some(row=>row.name==='value'));
});

test('API graph follows aliases, reexports, computed imports and pinned copies without selecting unrelated or ambiguous declarations',()=>{
  const files=[
    docUnit('app.ts','typescript',"import { a as b } from './lib'; import { test } from 'pkg';\nconst mod='./sub'; import(mod);"),
    docUnit('lib.ts','typescript',"export { start as a } from './sub';"),
    docUnit('sub.ts','typescript','// ok\nexport function start() {}'),
    docUnit('unrelated.ts','typescript','export function start() {}'),
    docUnit('omi.lock.json','json','{"packages":{"pkg":"1.0.0"},"python":{"helper":"1.2.3"},"types":{"lua":{"maths":"1.0.0"}}}'),
    docUnit('vendor/pkg/1.0.0/index.ts','typescript','export function test(){}'),
    docUnit('vendor/pkg/2.0.0/index.ts','typescript','export function other(){}'),
    docUnit('vendor/lua/maths/1.0.0/lib.lua','lua','function double(x) return x*2 end'),
    docUnit('vendor/lua/maths/0.0.1/lib.lua','lua','function obsolete() end'),
    docUnit('vendor/python/helper/1.2.3/helper.py','python','def work(): pass'),
    docUnit('main.py','python','from helper import work as run\nfrom absent import missing'),
  ];
  const api=apiDocumentation(files);
  assert.equal(api,apiDocumentation([...files].reverse()));
  assert.match(api,/b ← a \(line 1\) → sub\.ts:2/);
  assert.match(api,/\[module\] computed import \(line 2\) → sub\.ts:1/);
  assert.match(api,/test ← test .*vendor\/pkg\/1\.0\.0\/index.ts:1/);
  assert.match(api,/run ← work .*vendor\/python\/helper\/1\.2\.3\/helper.py:1/);
  assert.match(api,/\[pinned\] maths@1.0.0/);
  assert.match(api,/\[unresolved\] missing ← missing/);
  assert.doesNotMatch(api,/obsolete|other \(line/);
  const collision=apiDocumentation([...files,docUnit('helper.py','python','def work(): pass')]);
  assert.match(collision,/\[ambiguous\] import helper.py/);
  assert.doesNotMatch(collision,/\[declaration\] run ← work/);
  const cycle=apiDocumentation([docUnit('a.js','javascript',"export { x } from './b';"),docUnit('b.js','javascript',"export { x } from './a';")]);
  assert.match(cycle,/\[unresolved\] x ← x/);
});

test('API samples are snapshot-bound, safe Markdown, and checked by the release gate even after fresh tests',async()=>{
  const {observationMarkdown,observationFile,readObservations}=await import('../src/components/code/apiInspection.ts');
  const files=docFixture();
  const report=observationMarkdown(files,['x\n<script>bad()</script>\n# heading','y']);
  assert.match(report,/ {4}x <script>bad\(\)<\/script> # heading/);
  assert.equal(readObservations([...files].reverse(),report).length,2);
  assert.throws(()=>readObservations(files,report.replace('bad','good')));
  const manifest=docManifest(files);
  files.push(docUnit(documentationFile,'json',JSON.stringify(manifest)),docUnit(observationFile,'markdown',report));
  const tests=()=>testDocumentation(files,new AbortController().signal,async()=>({status:'done',output:'5'}));
  assert.ok(releaseSnapshot(files,manifest,'1.2.3',await tests()).some(row=>row.name===observationFile));
  files.push(docUnit('other.py','python','a=1'));
  const evidence=await tests();
  assert.throws(()=>releaseSnapshot(files,manifest,'1.2.3',evidence),/Stale API/);
});

test('API follows projected properties and literal program headers but keeps runtime spread and generated bodies opaque',()=>{
  const files=[
    docUnit('plugin.js','javascript',"Object.assign(API,{f() {}, ['a'+'b']:2, ...other}); Object.defineProperties(API,{count:{value:1}});\nReflect.get(API,'ab');"),
    docUnit('plugin.sh','shell',"eval 'fast() { echo hi; }'\neval \"$unknown\""),
    docUnit('plugin.sql','sql',"EXECUTE IMMEDIATE 'CREATE VIEW result AS SELECT 1';"),
  ];
  const api=apiDocumentation(files);
  for(const name of ['API.f','API.ab','API.count','fast','result']) assert.ok(api.includes('[projected] '+name+' '),api);
  assert.match(api,/\[possible\] Reflect.get → API.ab \(line 2\) → plugin.js:1/);
  assert.match(api,/\[runtime\] Object.assign/);
  assert.doesNotMatch(api,/echo hi|SELECT 1/);
});

test('API follows default, explicit and local exports through a pinned package subtree without leaking private names',()=>{
  const files=[
    docUnit('entry.js','javascript',"import run, {view, hidden} from 'ui';"),
    docUnit('omi.lock.json','json','{"packages":{"ui":"1.0.0"}}'),
    docUnit('vendor/ui/1.0.0/index.js','javascript',"import { show } from './views'; export {show as view};\nfunction hidden() {}\nexport default function init() {}"),
    docUnit('vendor/ui/1.0.0/views.js','javascript','export function show() {}'),
  ];
  const api=apiDocumentation(files);
  assert.match(api,/run ← default .*index.js:3/);
  assert.match(api,/view ← view .*views.js:1/);
  assert.match(api,/\[unresolved\] hidden ← hidden/);
});
