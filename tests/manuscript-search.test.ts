import assert from 'node:assert/strict';
import test from 'node:test';

import { createNoteAnnotation } from '../src/model/notes.ts';
import { searchNoteText } from '../src/model/noteSearch.ts';

import {
  countMatchesInBlockContent,
  countMatchesInText,
  findTextMatchRanges,
  replaceInBlockContent,
  replaceMatchInBlockContent,
  replaceMatchInText,
} from '../src/model/manuscriptSearch.ts';

test('counts matches in legacy plain-text block content', () => {
  assert.equal(countMatchesInBlockContent('alma Alma körte', 'alma'), 2);
  assert.equal(
    countMatchesInBlockContent('alma Alma körte', 'alma', { caseSensitive: true }),
    1,
  );
});

test('searches only Tiptap text nodes and preserves attributes', () => {
  const content = JSON.stringify({
    type: 'doc',
    attrs: { label: 'alma must not match here' },
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'alma ', marks: [{ type: 'italic' }] },
          { type: 'text', text: 'körte alma' },
        ],
      },
    ],
  });

  assert.equal(countMatchesInBlockContent(content, 'alma'), 2);

  const result = replaceInBlockContent(content, 'alma', 'szilva');
  assert.equal(result.replacements, 2);

  const parsed = JSON.parse(result.content);
  assert.equal(parsed.attrs.label, 'alma must not match here');
  assert.equal(parsed.content[0].content[0].text, 'szilva ');
  assert.deepEqual(parsed.content[0].content[0].marks, [{ type: 'italic' }]);
  assert.equal(parsed.content[0].content[1].text, 'körte szilva');
});

test('replaces only the selected rich-text occurrence', () => {
  const content = JSON.stringify({
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'alma ', marks: [{ type: 'italic' }] },
          { type: 'text', text: 'alma alma', marks: [{ type: 'bold' }] },
        ],
      },
    ],
  });

  const result = replaceMatchInBlockContent(content, 'alma', 'körte', 1);
  assert.equal(result.replacements, 1);
  const parsed = JSON.parse(result.content);
  assert.equal(parsed.content[0].content[0].text, 'alma ');
  assert.equal(parsed.content[0].content[1].text, 'körte alma');
  assert.deepEqual(parsed.content[0].content[1].marks, [{ type: 'bold' }]);
});

test('finds text ranges for result navigation', () => {
  assert.deepEqual(findTextMatchRanges('alma körte alma', 'alma'), [
    { start: 0, end: 4 },
    { start: 11, end: 15 },
  ]);
  assert.equal(countMatchesInText('Alma alma', 'alma'), 2);
  assert.deepEqual(replaceMatchInText('alma alma', 'alma', 'körte', 1), {
    text: 'alma körte',
    replacements: 1,
  });
});

test('whole-word matching uses Unicode letter and number boundaries', () => {
  const text = 'ár árvíz kör-ár ár2 2ár';
  assert.equal(
    countMatchesInBlockContent(text, 'ár', { wholeWord: true }),
    2,
  );
});

test('empty query never changes content', () => {
  const content = 'unchanged';
  assert.deepEqual(replaceInBlockContent(content, '', 'x'), {
    content,
    replacements: 0,
  });
});

test('note search edits the selected occurrence or all occurrences without changing citation data', () => {
  const note = createNoteAnnotation({ id: 'one', anchorId: 'ref', targetBlockId: 'block', body: 'Stale' });
  const marked = { type: 'text', text: 'MS-291', marks: [{ type: 'italic' }] };
  const citation = { type: 'omiCitation', attrs: { citationId: 'MS-291', label: 'MS-291' } };
  note.bodyContent = JSON.stringify({ type: 'doc', content: [
    { type: 'paragraph', content: [marked, { type: 'text', text: ' ' }, citation] },
    { type: 'paragraph', content: [marked] },
  ] });
  const before = structuredClone(note);
  assert.equal(searchNoteText(note, 'MS-291', {}).count, 2);
  assert.equal(searchNoteText(note, 'Stale', {}).count, 0);
  const one = searchNoteText(note, 'ms-291', {}, { occurrenceIndex: 1, replacement: 'MS-491' });
  assert.equal(one.update?.body, 'MS-291 MS-291\nMS-491');
  const all = searchNoteText(note, 'MS-291', {}, { replacement: 'MS-491' });
  assert.equal(all.update?.body, 'MS-491 MS-291\nMS-491');
  const result = JSON.parse(all.update!.rich!.bodyContent);
  assert.deepEqual(result.content[0].content[0], { ...marked, text: 'MS-491' });
  assert.deepEqual(result.content[0].content[2], citation);
  assert.equal(searchNoteText(note, 'MS-291', {}, { occurrenceIndex: 2, replacement: '' }).update, undefined);
  assert.deepEqual(note, before);
});

test('note replacement crosses adjacent marks, removes empty text nodes and respects word boundaries', () => {
  const note = createNoteAnnotation({ id: 'two', anchorId: 'ref', targetBlockId: 'block', body: 'régi régi' });
  const bold = [{ type: 'bold' }];
  note.bodyContent = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [
    { type: 'text', text: 'ré', marks: bold }, { type: 'text', text: 'gi ' },
    { type: 'text', text: 'régi', marks: bold },
  ] }] });
  assert.equal(searchNoteText(note, 'ré', { wholeWord: true }).count, 0);
  const next = searchNoteText(note, 'régi', { wholeWord: true }, { replacement: 'új' }).update!;
  assert.equal(next.body, 'új új');
  assert.deepEqual(JSON.parse(next.rich!.bodyContent).content[0].content[0].marks, bold);
  const removed = searchNoteText(note, 'régi', {}, { replacement: '' }).update!;
  assert.equal(removed.body, '');
  assert.deepEqual(JSON.parse(removed.rich!.bodyContent).content[0].content, [{ type: 'text', text: ' ' }]);
});

test('note search keeps legacy text editable and skips broken rich data and LaTeX citation commands', () => {
  const note = createNoteAnnotation({ id: 'three', anchorId: 'ref', targetBlockId: 'block', body: 'legacy' });
  assert.deepEqual(searchNoteText(note, 'legacy', {}, { replacement: 'edited' }).update, { body: 'edited' });
  note.bodyContent = '{broken';
  assert.deepEqual(searchNoteText(note, 'legacy', {}, { replacement: '' }), { count: 0 });
  note.bodyContent = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [
    { type: 'text', text: '\\cite{legacy}', marks: [{ type: 'omiLatexCitation' }] },
  ] }] });
  assert.equal(searchNoteText(note, 'legacy', {}).count, 0);
});
