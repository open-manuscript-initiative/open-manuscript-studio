import assert from 'node:assert/strict';
import test from 'node:test';

import {
  countManuscriptWords,
  createComputedField,
  resolveComputedField,
  validateComputedFields,
} from '../src/model/computedFields.ts';
import { createSectionHeadingBlock } from '../src/model/atomicTextBlocks.ts';
import type { OmiSection } from '../src/types/omi.ts';
import { createSemanticField } from '../src/model/semanticFields.ts';

function manuscript() {
  return {
    schema: 'https://openmanuscript.org/schemas/omi-manuscript-0.3.schema.json' as const,
    id: 'm1', version: '0.1.0', identityModelVersion: 'OMI-SPEC-150@0.1.0' as const,
    locale: 'en', title: 'A semantic title', subtitle: 'Subtitle', abstract: 'Short abstract', keywords: [],
    agents: [], contributions: [], tombstones: [], annotations: [], citations: [],
    sections: [{ id: 's1', title: 'Introduction', blocks: [{ id: 'b1', type: 'paragraph', content: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Three words here' }] }] }) }] }],
    createdAt: '2026-01-02T12:00:00.000Z', updatedAt: '2026-02-03T12:00:00.000Z',
  };
}

test('document property and count fields resolve from live manuscript state', () => {
  const doc = manuscript();
  const title = createComputedField({ label: 'Title', kind: 'document-property', property: 'title' }, '2026-01-01T00:00:00.000Z');
  const sections = createComputedField({ label: 'Sections', kind: 'section-count' }, '2026-01-01T00:00:00.000Z');
  assert.equal(resolveComputedField(doc, title, 'en'), 'A semantic title');
  assert.equal(resolveComputedField(doc, sections, 'en'), '1');
  assert.equal(countManuscriptWords(doc), 10);
});

test('semantic-field computed values follow the source field', () => {
  const source = createSemanticField({ id: 'sf1', role: 'funding-statement', label: 'Funding', valueType: 'text', value: 'Grant 42' }, '2026-01-01T00:00:00.000Z');
  const field = createComputedField({ label: 'Funding value', kind: 'semantic-field', semanticFieldId: source.id }, '2026-01-01T00:00:00.000Z');
  const doc = { ...manuscript(), semanticFields: [source], computedFields: [field] };
  assert.equal(resolveComputedField(doc, field, 'en'), 'Grant 42');
  assert.deepEqual(validateComputedFields(doc), []);
});

test('cross-reference fields resolve current target numbering and titles', () => {
  const field = createComputedField({ label: 'Introduction reference', kind: 'cross-reference', crossReferenceTargetId: 's1', crossReferenceDisplayStyle: 'label-number-title' }, '2026-01-01T00:00:00.000Z');
  const doc = { ...manuscript(), computedFields: [field] };
  assert.match(resolveComputedField(doc, field, 'en'), /Introduction/);
  assert.deepEqual(validateComputedFields(doc), []);
});

test('validation reports missing dynamic sources instead of silently retargeting', () => {
  const missingSemantic = createComputedField({ label: 'Missing semantic source', kind: 'semantic-field', semanticFieldId: 'gone' }, '2026-01-01T00:00:00.000Z');
  const missingTarget = createComputedField({ label: 'Missing xref target', kind: 'cross-reference', crossReferenceTargetId: 'gone' }, '2026-01-01T00:00:00.000Z');
  const doc = { ...manuscript(), computedFields: [missingSemantic, missingTarget] };
  assert.deepEqual(validateComputedFields(doc).map((issue) => issue.type), ['missing-semantic-field', 'missing-cross-reference-target']);
});

test('current date uses deterministic supplied time and ISO presentation when requested', () => {
  const field = createComputedField({ label: 'Today', kind: 'current-date', dateStyle: 'iso' }, '2026-01-01T00:00:00.000Z');
  assert.equal(resolveComputedField(manuscript(), field, 'en', new Date('2026-08-26T07:00:00.000Z')), '2026-08-26');
});

const words = createComputedField({ label: 'Words', kind: 'word-count' });
const paragraph = (id: string, content: string) => ({ id, type: 'paragraph', content });
const body = (sections: OmiSection[]) => ({ ...manuscript(), title: '', subtitle: '', abstract: '', sections });

test('moving the same text through flat sections, nested sections and block children preserves the live count', () => {
  const first = paragraph('a', 'Két szó');
  const second = paragraph('b', 'Ez itt négy szó.');
  const one = { id: 'one', title: '', blocks: [first] };
  const two = { id: 'two', title: '', blocks: [second] };
  const doc = body([one, two]);
  for (const sections of [
    [one, two],
    [one, { ...two, parentSectionId: one.id }],
    [{ ...one, children: [two] }],
    [{ ...one, children: [{ id: 'middle', title: '', blocks: [], children: [two] }] }],
    [{ ...one, blocks: [{ ...first, children: [{ ...paragraph('group', ''), children: [second] }] }] }],
  ]) {
    doc.sections = sections;
    const before = structuredClone(doc);
    assert.equal(resolveComputedField(doc, words), '6');
    assert.deepEqual(doc, before);
  }
  second.content = 'Öt szó van itt most.';
  assert.equal(resolveComputedField(doc, words), '7');
});

test('section titles count once with or without a matching editable heading, and distinct headings count too', () => {
  const section: OmiSection = { id: 'inner', title: 'Two words', blocks: [] };
  const doc = body([{ id: 'outer', title: 'Introduction', blocks: [], children: [section] }]);
  assert.equal(resolveComputedField(doc, words), '3');
  section.blocks.push(createSectionHeadingBlock(section.title, 2));
  assert.equal(resolveComputedField(doc, words), '3');
  section.blocks[0] = createSectionHeadingBlock('Independent heading', 3);
  assert.equal(resolveComputedField(doc, words), '5');
});

test('a synchronized title never restores hidden heading text or duplicates a linked label', () => {
  const heading = createSectionHeadingBlock('Public private Figure 1');
  heading.content = JSON.stringify({ type: 'doc', content: [{ type: 'heading', content: [
    { type: 'text', text: 'Public ' },
    { type: 'text', text: 'private ', marks: [{ type: 'omiHiddenText', attrs: { value: true } }] },
    { type: 'omiCrossReference', attrs: { label: 'Figure 1' } },
  ] }] });
  const doc = body([{ id: 's', title: 'Public private Figure 1', blocks: [heading] }]);
  assert.equal(resolveComputedField(doc, words), '3');
  doc.sections[0]!.title = 'Public Figure 1';
  assert.equal(resolveComputedField(doc, words), '3');
});

test('note references, footnotes, endnotes and editorial comments do not add words to body text', () => {
  const content = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [
    { type: 'text', text: 'Visible' }, { type: 'omiNote', attrs: { noteId: 'n1', label: '1' } },
    { type: 'text', text: ' words' }, { type: 'omiNote', attrs: { noteId: 'n2', label: 'ii' } },
  ] }] });
  const doc = {
    ...body([{ id: 's', title: '', blocks: [paragraph('b', content)] }]),
    annotations: [
      { id: 'n1', type: 'note', renderingHint: 'footnote', body: 'Footnote body', targetBlockId: 'b' },
      { id: 'n2', type: 'note', renderingHint: 'endnote', body: 'Endnote body', targetBlockId: 'b' },
      { id: 'c', type: 'comment', renderingHint: 'hidden', body: 'Private comment', targetBlockId: 'b' },
    ] as const,
  };
  assert.equal(countManuscriptWords(doc), 2);
});

test('hidden runs and excluded source are omitted while visible text, output and child blocks remain', () => {
  const run = (text: string, value: boolean | string) => ({
    type: 'text', text, marks: [{ type: 'omiHiddenText', attrs: { value } }],
  });
  const content = JSON.stringify({ type: 'doc', content: [
    { type: 'paragraph', content: [run('Hidden ', true), run('also hidden ', 'true'), run('Visible', false)] },
    { type: 'codeBlock', attrs: { omiHideFromPublication: true }, content: [{ type: 'text', text: 'excluded source' }] },
    { type: 'codeBlock', attrs: { omiSourceName: 'saved.omi.tex' }, content: [{ type: 'text', text: 'private archive' }] },
    { type: 'codeBlock', attrs: { language: 'output' }, content: [{ type: 'text', text: 'Result' }] },
  ] });
  const doc = body([{ id: 's', title: '', blocks: [
    { ...paragraph('b', content), children: [paragraph('child', 'Child')] },
  ] }]);
  assert.equal(resolveComputedField(doc, words), '3');
});

test('inline formatting preserves words, while paragraphs, breaks and tabs separate them', () => {
  const content = JSON.stringify({ type: 'doc', content: [
    { type: 'paragraph', content: [
      { type: 'text', text: 'kéz' }, { type: 'text', text: 'irat', marks: [{ type: 'bold' }] },
      { type: 'hardBreak' }, { type: 'text', text: 'O’Brien' }, { type: 'omiTab' }, { type: 'text', text: '17.5' },
    ] },
    { type: 'paragraph', content: [{ type: 'text', text: 'north-west' }] },
  ] });
  assert.equal(countManuscriptWords(body([{ id: 's', title: '', blocks: [
    paragraph('a', content), paragraph('b', '<p>Legacy text</p>'), paragraph('c', '2026'),
  ] }])), 7);
});
