import assert from 'node:assert/strict';
import test from 'node:test';
import { Schema, Fragment } from '@tiptap/pm/model';
import { DerivedMemoryPool, cacheBudgetMiB, createDerivedCache, MIB } from '../src/model/derivedMemoryCache.ts';
import { ContinuousSnapshotCache } from '../src/editor/continuousSnapshotCache.ts';
import type { JSONContent } from '@tiptap/core';

import {
  buildContinuousManuscriptDocument,
  OMI_VISUAL_NODE,
  projectContinuousManuscriptDocument,
} from '../src/editor/continuousManuscriptDocument.ts';
import { getParentSectionId } from '../src/model/sectionStructure.ts';
import { createTableBlock } from '../src/model/visualBlocks.ts';
import type { OmiBlock, OmiSection } from '../src/types/omi.ts';

test('continuous document round-trip preserves hierarchical OMI structure', () => {
  const sections: OmiSection[] = [
    section('section-a', 'First', [
      textBlock('heading-a', 'heading', 'heading', 'First', { level: 1 }),
      textBlock('paragraph-a', 'paragraph', 'paragraph', 'Alpha'),
    ]),
    {
      ...section('section-b', 'Second', [
        textBlock('heading-b', 'heading', 'heading', 'Second', { level: 2 }),
        textBlock('paragraph-b', 'paragraph', 'paragraph', 'Beta'),
      ]),
      parentSectionId: 'section-a',
    } as OmiSection,
  ];

  const projected = projectContinuousManuscriptDocument(
    buildContinuousManuscriptDocument(sections),
    sections,
  );

  assert.deepEqual(projected.map((item) => item.id), ['section-a', 'section-b']);
  assert.equal(getParentSectionId(projected[1]!), 'section-a');
  assert.deepEqual(
    projected.flatMap((item) => item.blocks.map((block) => block.id)),
    ['heading-a', 'paragraph-a', 'heading-b', 'paragraph-b'],
  );
  assert.equal(projected[1]?.title, 'Second');
});

test('an untitled section retains its body without an artificial heading', () => {
  const sections = [section('section-a', '', [
    textBlock('paragraph-a', 'paragraph', 'paragraph', 'Body'),
  ])];

  const document = buildContinuousManuscriptDocument(sections);

  assert.equal(document.content?.length, 1);
  assert.equal(document.content?.[0]?.type, 'paragraph');
  assert.equal(document.content?.[0]?.attrs?.omiSectionId, 'section-a');
  assert.equal(document.content?.[0]?.attrs?.omiBlockId, 'paragraph-a');
});

test('two unheaded contributions keep independent section IDs during whole-document editing', () => {
  const sections = ['a', 'b'].map(id => section(id, '', [textBlock(id + '-body', 'paragraph', 'paragraph', id)]));
  const document = buildContinuousManuscriptDocument(sections);
  document.content![1]!.content = [{type:'text', text:'edited second contribution'}];
  const projected = projectContinuousManuscriptDocument(document, sections);
  assert.deepEqual(projected.map(s => [s.id, s.blocks[0]?.id]), [['a','a-body'], ['b','b-body']]);
});

test('a paragraph split keeps the original ID and assigns a new stable block ID', () => {
  const sections = [section('section-a', 'First', [
    textBlock('heading-a', 'heading', 'heading', 'First', { level: 1 }),
    textBlock('paragraph-a', 'paragraph', 'paragraph', 'Alpha'),
  ])];
  const document = buildContinuousManuscriptDocument(sections);
  const paragraph = document.content?.[1];
  assert.ok(paragraph);
  document.content?.splice(2, 0, {
    ...paragraph,
    content: [{ type: 'text', text: 'Beta' }],
  });

  const ids = ['new-block'];
  const projected = projectContinuousManuscriptDocument(document, sections, {
    createId: () => ids.shift() ?? 'fallback',
  });

  assert.deepEqual(
    projected[0]?.blocks.map((block) => block.id),
    ['heading-a', 'paragraph-a', 'new-block'],
  );
});

test('paragraph style assignments survive the continuous editor round-trip', () => {
  const styled = {
    ...textBlock('paragraph-a', 'paragraph', 'paragraph', 'Alpha'),
    paragraphStyleId: 'first-paragraph',
  };
  const sections = [section('section-a', 'First', [styled])];
  const document = buildContinuousManuscriptDocument(
    sections,
    new Map(),
    new Map([['first-paragraph', 'body']]),
  );

  assert.equal(document.content?.[1]?.attrs?.omiParagraphStyleId, 'first-paragraph');
  assert.equal(document.content?.[1]?.attrs?.omiNextParagraphStyleId, 'body');
  const projected = projectContinuousManuscriptDocument(document, sections);
  assert.equal(
    projected[0]?.blocks.find((block) => block.id === 'paragraph-a')?.paragraphStyleId,
    'first-paragraph',
  );
});

test('the default paragraph style supplies its next style without becoming stored metadata', () => {
  const firstParagraph = textBlock(
    'paragraph-a',
    'paragraph',
    'paragraph',
    'Alpha',
  );
  const sections = [section('section-a', 'First', [firstParagraph])];

  const document = buildContinuousManuscriptDocument(
    sections,
    new Map(),
    new Map([
      ['body', 'first-paragraph'],
      ['first-paragraph', 'body'],
    ]),
    'body',
  );
  const paragraph = document.content?.find(
    (node) => node.attrs?.omiBlockId === firstParagraph.id,
  );

  assert.equal(paragraph?.attrs?.omiParagraphStyleId, null);
  assert.equal(paragraph?.attrs?.omiNextParagraphStyleId, 'first-paragraph');
  const projected = projectContinuousManuscriptDocument(document, sections);
  const projectedParagraph = projected.flatMap((section) => section.blocks)
    .find((block) => block.id === firstParagraph.id);
  assert.equal(projectedParagraph?.paragraphStyleId, undefined);
});

test('turning a paragraph into a heading creates a subsection automatically', () => {
  const styledParagraph = {
    ...textBlock('paragraph-a', 'paragraph', 'paragraph', 'New subsection'),
    paragraphStyleId: 'first-paragraph',
  };
  const sections = [section('section-a', 'First', [
    textBlock('heading-a', 'heading', 'heading', 'First', { level: 1 }),
    styledParagraph,
  ])];
  const document = buildContinuousManuscriptDocument(sections);
  const paragraph = document.content?.[1];
  assert.ok(paragraph);
  paragraph.type = 'heading';
  paragraph.attrs = { ...paragraph.attrs, level: 2, omiBlockType: 'heading' };

  const projected = projectContinuousManuscriptDocument(document, sections, {
    createId: () => 'section-b',
  });

  assert.equal(projected.length, 2);
  assert.equal(projected[1]?.id, 'section-b');
  assert.equal(projected[1]?.title, 'New subsection');
  assert.equal(getParentSectionId(projected[1]!), 'section-a');
  assert.equal(projected[1]?.blocks[0]?.id, 'paragraph-a');
  assert.equal(projected[1]?.blocks[0]?.paragraphStyleId, undefined);
});

test('deleting a heading merges its following blocks into the preceding section', () => {
  const sections = [
    section('section-a', 'First', [
      textBlock('heading-a', 'heading', 'heading', 'First', { level: 1 }),
      textBlock('paragraph-a', 'paragraph', 'paragraph', 'Alpha'),
    ]),
    section('section-b', 'Second', [
      textBlock('heading-b', 'heading', 'heading', 'Second', { level: 1 }),
      textBlock('paragraph-b', 'paragraph', 'paragraph', 'Beta'),
    ]),
  ];
  const document = buildContinuousManuscriptDocument(sections);
  document.content = document.content?.filter(
    (node) => node.attrs?.omiBlockId !== 'heading-b',
  );

  const projected = projectContinuousManuscriptDocument(document, sections);

  assert.equal(projected.length, 1);
  assert.deepEqual(
    projected[0]?.blocks.map((block) => block.id),
    ['heading-a', 'paragraph-a', 'paragraph-b'],
  );
});

test('section tab stops are projected into editor DOM metadata without becoming block data', () => {
  const sections = [{
    ...section('section-a', 'First', [
      textBlock('heading-a', 'heading', 'heading', 'First', { level: 1 }),
      textBlock('paragraph-a', 'paragraph', 'paragraph', 'Name'),
    ]),
    layout: { tabStopsMm: [20, 45, 80] },
  }];
  const document = buildContinuousManuscriptDocument(sections);

  assert.equal(document.content?.[0]?.attrs?.omiTabStopsMm, '20 45 80');
  assert.equal(document.content?.[1]?.attrs?.omiTabStopsMm, '20 45 80');

  const projected = projectContinuousManuscriptDocument(document, sections);
  assert.deepEqual(projected[0]?.layout?.tabStopsMm, [20, 45, 80]);
  assert.equal(
    JSON.parse(projected[0]?.blocks[1]?.content ?? '{}').content?.[0]?.attrs?.omiTabStopsMm,
    undefined,
  );
});

test('structured visual blocks remain atomic nodes and preserve their data', () => {
  const table = createTableBlock([['Name', 'Value'], ['A', '1']], {}, 'table-a');
  const sections = [section('section-a', 'First', [
    textBlock('heading-a', 'heading', 'heading', 'First', { level: 1 }),
    table,
  ])];

  const document = buildContinuousManuscriptDocument(sections);
  assert.equal(document.content?.[1]?.type, OMI_VISUAL_NODE);
  const projected = projectContinuousManuscriptDocument(document, sections);

  assert.deepEqual(projected[0]?.blocks[1], table);
});

function section(id: string, title: string, blocks: OmiBlock[]): OmiSection {
  return { id, title, blocks };
}

function textBlock(
  id: string,
  blockType: string,
  nodeType: string,
  text: string,
  attrs?: Record<string, unknown>,
): OmiBlock {
  return {
    id,
    type: blockType,
    content: JSON.stringify({
      type: 'doc',
      content: [{
        type: nodeType,
        ...(attrs ? { attrs } : {}),
        content: [{ type: 'text', text }],
      }],
    }),
  };
}


test('a named legacy section still receives its heading', () => {
  const document = buildContinuousManuscriptDocument([
    section('section-a', 'Chapter title', [
      textBlock('paragraph-a', 'paragraph', 'paragraph', 'Body'),
    ]),
  ]);
  assert.equal(document.content?.[0]?.type, 'heading');
  assert.equal(document.content?.[0]?.content?.[0]?.text, 'Chapter title');
});

test('deleting the first heading does not recreate it when the document reopens', () => {
  const sections = [section('section-a', 'Chapter title', [
    textBlock('heading-a', 'heading', 'heading', 'Chapter title', { level: 1 }),
    textBlock('paragraph-a', 'paragraph', 'paragraph', 'Keep this body'),
  ])];
  const document = buildContinuousManuscriptDocument(sections);
  document.content = document.content?.filter((node) => node.type !== 'heading');
  const projected = projectContinuousManuscriptDocument(document, sections);
  const reopened = buildContinuousManuscriptDocument(projected);
  assert.equal(projected[0]?.title, '');
  assert.equal(reopened.content?.length, 1);
  assert.equal(reopened.content?.[0]?.type, 'paragraph');
  assert.equal(reopened.content?.[0]?.content?.[0]?.text, 'Keep this body');
});

test('large continuous snapshots serialize exactly and only replace edited top-level projections', () => {
  const schema = new Schema({ nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'text*', attrs: {
      omiBlockId: { default: null }, omiSectionId: { default: null },
      omiBlockType: { default: 'paragraph' },
    } },
    text: {},
  } });
  const paragraphs = Array.from({ length: 2000 }, (_, index) => schema.node('paragraph', {
    omiBlockId: 'p-' + index, omiSectionId: 'large', omiBlockType: 'paragraph',
  }, schema.text('Long manuscript paragraph ' + index + ' — ' + 'text '.repeat(100))));
  const doc = schema.node('doc', null, paragraphs);
  const cache = new ContinuousSnapshotCache();
  const projectionCache = new WeakMap<JSONContent, string>();
  const first = cache.snapshot(doc);
  assert.equal(first.serialized, JSON.stringify(doc.toJSON()));
  const initial = projectContinuousManuscriptDocument(first.document, [], { textContentCache: projectionCache });
  const index = 1234;
  const changed = paragraphs[index]!.copy(Fragment.from(schema.text('Edited paragraph')));
  const nextDoc = doc.copy(Fragment.fromArray(paragraphs.map((node, i) => i === index ? changed : node)));
  const second = cache.snapshot(nextDoc);
  assert.equal(second.serialized, JSON.stringify(nextDoc.toJSON()));
  assert.equal(second.document.content!.filter((node, i) => node === first.document.content![i]).length, 1999);
  const optimized = projectContinuousManuscriptDocument(second.document, initial, { textContentCache: projectionCache });
  const full = projectContinuousManuscriptDocument(JSON.parse(second.serialized), initial);
  assert.deepEqual(optimized, full);
  assert.equal(optimized[0]!.blocks.filter((block, i) => block === initial[0]!.blocks[i]).length, 1999);
  assert.equal(optimized[0]!.blocks[index]!.id, 'p-1234');
  const undo = cache.snapshot(doc);
  assert.equal(undo.serialized, first.serialized);
  assert.deepEqual(projectContinuousManuscriptDocument(undo.document, optimized, { textContentCache: projectionCache }), initial);
  // Moving nodes changes order, not their serialization or their semantic IDs.
  const reordered = cache.snapshot(doc.copy(Fragment.fromArray([paragraphs[1]!, paragraphs[0]!, ...paragraphs.slice(2)])));
  const moved = projectContinuousManuscriptDocument(reordered.document, initial, { textContentCache: projectionCache });
  assert.deepEqual(moved[0]!.blocks.slice(0, 2).map(block => block.id), ['p-1', 'p-0']);
});

test('shared derived cache obeys budget, LRU, oversize and pressure without altering source', () => {
  const pool = new DerivedMemoryPool();
  pool.setBudget(512);
  const a = createDerivedCache<object, string>(() => 256, pool);
  const b = createDerivedCache<object, string>(() => 256, pool);
  const first = {}, second = {}, third = {};
  a.set(first, 'one'); b.set(second, 'two');
  assert.equal(a.get(first), 'one');
  a.set(third, 'three');
  assert.equal(b.get(second), undefined);
  assert.equal(a.get(first), 'one');
  assert.equal(pool.estimatedBytes, 512);
  pool.setBudget(0);
  assert.equal(a.get(first), undefined);
  assert.equal(pool.estimatedBytes, 0);
  a.set(first, 'one');
  assert.equal(a.get(first), undefined);
  pool.setBudget(MIB);
  a.set(first, 'one');
  pool.clear();
  assert.equal(a.get(first), undefined);
  assert.equal(cacheBudgetMiB(2, true, 'performance'), 16);
  assert.equal(cacheBudgetMiB(6, true, 'balanced'), 64);
  assert.equal(cacheBudgetMiB(8, true, 'performance'), 256);
  assert.equal(cacheBudgetMiB(12, false, 'economy'), 128);
  assert.equal(cacheBudgetMiB(undefined, true, 'balanced'), 16);
  assert.equal(cacheBudgetMiB(8, true, 'performance', 240), 0);
  assert.equal(cacheBudgetMiB(8, true, 'performance', 512), 32);
});


test('opening a continuous document warms bounded projections without synthetic cache hits', () => {
  const schema = new Schema({ nodes: {
    doc: { content: 'paragraph+' }, paragraph: { content: 'text*' }, text: {},
  } });
  const doc = schema.node('doc', null, Array.from({ length: 40 }, (_, index) =>
    schema.node('paragraph', null, schema.text('Paragraph ' + index))));
  const pool = new DerivedMemoryPool();
  pool.setBudget(MIB);
  const cache = new ContinuousSnapshotCache(pool);
  assert.equal(cache.warmSlice(doc, 0, 16), 16);
  assert.equal(pool.size, 16);
  assert.equal(pool.hits, 0);
  assert.equal(pool.misses, 0);
  assert.equal(cache.warmSlice(doc, 16, 16), 32);
  assert.equal(cache.warmSlice(doc, 32, 16), undefined);
  assert.equal(pool.size, 40);
  assert.equal(cache.snapshot(doc).serialized, JSON.stringify(doc.toJSON()));
  assert.equal(pool.hits, 40);
  assert.equal(pool.misses, 0);
  pool.clear();
  pool.setBudget(2048);
  const existing = createDerivedCache<object, string>(() => 1024, pool);
  const key = {};
  existing.set(key, 'keep');
  cache.warmSlice(doc);
  assert.ok(pool.estimatedBytes <= 1536);
  assert.equal(existing.get(key), 'keep');
  pool.setBudget(0);
  assert.equal(cache.warmSlice(doc), undefined);
  assert.equal(pool.size, 0);
});

test('derived cache accounting stays exact across replacement, eviction and reset', () => {
  const pool = new DerivedMemoryPool();
  const cache = createDerivedCache<object, string>(value => value.length * 256, pool);
  const a = {}, b = {};
  pool.setBudget(1024);
  cache.set(a, 'aa');
  cache.set(a, 'a');
  cache.set(b, 'bb');
  assert.equal(pool.estimatedBytes, 768);
  assert.equal(pool.size, 2);
  pool.setBudget(512);
  assert.equal(cache.get(a), undefined);
  assert.equal(cache.get(b), 'bb');
  assert.equal(pool.estimatedBytes, 512);
  pool.clear();
  cache.set(a, 'a');
  assert.equal(pool.estimatedBytes, 256);
  assert.equal(pool.size, 1);
  assert.equal(cache.get(a), 'a');
});

test('large hierarchical workspace projections read parent relationships linearly and preserve heading levels', () => {
  function project(count: number) {
    let reads = 0;
    const sections = Array.from({ length: count }, (_, index) => ({
      id: 's-' + index, title: 'Heading ' + index,
      get parentSectionId() {
        reads++;
        return index % 4 ? 's-' + (index - 1) : undefined;
      },
      blocks: [{ id: 'p-' + index, type: 'paragraph' as const, content: 'Body' }],
    }));
    const nodes = buildContinuousManuscriptDocument(sections).content!;
    assert.equal(nodes.length, count * 2);
    for (let index = 0; index < count; index++) {
      const heading = nodes[2 * index]!;
      assert.equal(heading.attrs?.level, index % 4 + 1);
      assert.equal(heading.attrs?.omiSectionId, sections[index]!.id);
      assert.equal(nodes[2 * index + 1]!.attrs?.omiBlockId, 'p-' + index);
    }
    return reads;
  }
  const short = project(300);
  assert.ok(short > 0);
  assert.equal(project(2400), 8 * short);
});
