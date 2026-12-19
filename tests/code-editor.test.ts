import assert from 'node:assert/strict';
import test from 'node:test';
import { EditorState as CodeState } from '@codemirror/state';
import { chartResult, readDataOutput, tableResult, chartLabels } from '../src/components/code/visualOutput.ts';
import { syntax } from '../src/components/code/codeLanguages.ts';
import { Schema } from '@tiptap/pm/model';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { history, undo } from '@tiptap/pm/history';
import { codeAtSelection, codeFileName, codeLanguages, codeLimit, codeTransaction, languageForFile, languages, readCodeFile } from '../src/editor/codeDocument.ts';
import { buildContinuousManuscriptDocument, projectContinuousManuscriptDocument, OMI_VISUAL_NODE } from '../src/editor/continuousManuscriptDocument.ts';
import { renderHtmlArticle } from '../src/services/exportHtml.ts';
import { renderJatsArticle } from '../src/services/exportJats.ts';
import { createTestManuscript } from './testManuscriptFixture.ts';

const attrs = { omiBlockId: { default: null }, omiSectionId: { default: null } };
const schema = new Schema({ nodes: {
  doc: { content: 'block+' },
  paragraph: { group: 'block', content: 'inline*', attrs },
  text: { group: 'inline' },
  note: { group: 'inline', inline: true, atom: true },
  [OMI_VISUAL_NODE]: { group: 'block', atom: true, attrs: {
    ...attrs, omiVisual: { default: null }, omiBlockType: { default: null }, omiAnchorId: { default: null },
  } },
  codeBlock: { group: 'block', content: 'text*', marks: '', code: true, attrs: { ...attrs, language: { default: null } } },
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
