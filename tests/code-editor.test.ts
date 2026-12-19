import assert from 'node:assert/strict';
import test from 'node:test';
import { EditorState as CodeState } from '@codemirror/state';
import { syntax } from '../src/components/code/codeLanguages.ts';
import { Schema } from '@tiptap/pm/model';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { history, undo } from '@tiptap/pm/history';
import { codeAtSelection, codeFileName, codeLanguages, codeLimit, codeTransaction, languageForFile, languages, readCodeFile } from '../src/editor/codeDocument.ts';
import { buildContinuousManuscriptDocument, projectContinuousManuscriptDocument } from '../src/editor/continuousManuscriptDocument.ts';
import { renderHtmlArticle } from '../src/services/exportHtml.ts';
import { renderJatsArticle } from '../src/services/exportJats.ts';
import { createTestManuscript } from './testManuscriptFixture.ts';

const attrs = { omiBlockId: { default: null }, omiSectionId: { default: null } };
const schema = new Schema({ nodes: {
  doc: { content: 'block+' },
  paragraph: { group: 'block', content: 'inline*', attrs },
  text: { group: 'inline' },
  note: { group: 'inline', inline: true, atom: true },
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
  assert.equal(codeTransaction(original, '', 'text'), null);
  const inserted = original.apply(codeTransaction(original, 'print(1)', 'python')!);
  assert.ok(inserted.doc.firstChild?.eq(original.doc.firstChild!));
  const updated = inserted.apply(codeTransaction(inserted, 'print(2)', 'r')!);
  assert.equal(updated.doc.childCount, 2);
  assert.equal(codeAtSelection(updated)?.attrs.language, 'r');
  assert.equal(codeAtSelection(updated)?.textContent, 'print(2)');
  assert.ok(undo(updated, tr => assert.ok(updated.apply(tr).doc.eq(inserted.doc))));
});

test('code replaces an empty paragraph and keeps its identity and whitespace through OMI and publication exports', () => {
  const source = '<script>\n\t  a && b\n</script>\n';
  const empty = paragraphState(true);
  const created = empty.apply(codeTransaction(empty, 'a', 'text')!);
  const edited = created.apply(codeTransaction(created, source, 'html')!);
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
