import assert from 'node:assert/strict';
import test from 'node:test';
import { createPublicationPaginationEngine, publicationWorkerSections, type PublicationWorkerRequest, type PublicationWorkerResponse } from '../src/components/publicationPaginationEngine.ts';
import { packPublicationBlocks, unpackPublicationBlocks } from '../src/components/publicationPaginationTransfer.ts';
import { createPublicationPaginationWorkerClient, type PublicationWorkerPort } from '../src/components/publicationPaginationWorkerClient.ts';
import { canvasPageGeometry } from '../src/components/publicationPageGeometry.ts';
import { createFrameLayout, flowFrameStories, FRAME_LAYOUT_EXTENSION, linkFrames, unlinkFrames, updateFrameStoryText, validateFrameLayout, RECTANGLE_POINTS, type PublicationFrame } from '../src/model/publicationFrames.ts';
import { paginateAutomaticFrameLayout, createDefaultFlowFrameLayout } from '../src/model/publicationAutoFlow.ts';
import { framePageStyle, withFramePages } from '../src/model/publicationFramePages.ts';
import { paginatePublicationBlocks, publicationSectionFitWarnings, createIncrementalPublicationPaginator, createPublicationPageMetricsResolver, type PublicationFlowBlock } from '../src/components/publicationPageLayout.ts';
import { capturePublicationPageStyle, resolvePublicationPageStyle, validatePublicationPageStyles, withoutPublicationPageAssignments } from '../src/model/publicationPageStyles.ts';
import { clonePublicationStyleTemplate, clonePublicationPublisherTemplate, renderStyleBasedHtml, withInsertedPublicationPages } from '../src/services/publicationStyleExport.ts';
import { resolvePublicationProfile } from '../src/model/publicationProfile.ts';
import { createVersionedTestManuscript } from './testManuscriptFixture.ts';
import { serializeOmiJson } from '../src/services/exportOmi.ts';
import { parseOmiJson } from '../src/services/omiPortableFormat.ts';
import { useStudioStore } from '../src/app/useStudioStore.ts';
import { stageMoveSectionSibling } from '../src/app/sectionActions.ts';
import { stageAppliedPublicationStyle } from '../src/app/publicationTemplateActions.ts';

const measure = (text: string) => text.length;
const metrics = (index: number) => ({ bodyHeight: 100, bodyTop: index * 120 });
function frame(id: string, page: number, storyId = 'story'): PublicationFrame {
  return { id, name: id, kind: 'text', page, storyId, styleId: 'frame-style-default',
    xMm: 10, yMm: 10, widthMm: 80, heightMm: 40, rotation: 0, shape: 'rectangle', points: structuredClone(RECTANGLE_POINTS) };
}
function brokenStory(kind: 'page' | 'frame') {
  const layout = withFramePages(createFrameLayout());
  layout.page.count = 2;
  layout.pages!.push({ id: 'page-2', styleId: layout.pageStyles![0]!.id });
  layout.stories = [{ id: 'story', name: 'Story', text: 'FIRST SECOND', breaks: [{ offset: 6, kind }] }];
  layout.frames = [{ ...frame('one', 0), nextFrameId: 'two' }, { ...frame('two', 0), nextFrameId: 'three' }, frame('three', 1)];
  return layout;
}

test('page breaks skip same-page linked frames while frame breaks use them, preserving every character', () => {
  for (const kind of ['page', 'frame'] as const) {
    const layout = brokenStory(kind);
    const result = flowFrameStories(layout, measure);
    assert.equal(result.frames[0]!.end, 6);
    assert.equal(result.frames[1]!.end, kind === 'page' ? 6 : layout.stories[0]!.text.length);
    assert.equal(result.frames.flatMap((item) => item.lines.map((line) => line.text)).join(''), 'FIRST SECOND');
    assert.equal(result.overflow.length, 0);
    layout.stories[0]!.breaks = [];
    assert.equal(flowFrameStories(layout, measure).frames[0]!.end, layout.stories[0]!.text.length);
  }
});

test('break at a full-frame boundary is consumed once, with no empty continuation page', () => {
  const layout = brokenStory('page');
  layout.frames[0]!.heightMm = 5;
  layout.frames[0]!.widthMm = 12;
  layout.styles[0]!.properties.paddingMm = 0;
  layout.styles[0]!.properties.fontSizePt = 10;
  layout.styles[0]!.properties.lineHeightPt = 10;
  layout.frames[0]!.widthMm = 6;
  const result = flowFrameStories(layout, measure);
  assert.equal(result.frames[0]!.end, 6);
  assert.equal(result.frames[2]!.start, 6);
  assert.equal(result.frames[2]!.end, 12);
});

test('break anchors follow edits, collapse safely on deletion, and survive linking/unlinking and OMI round-trip', () => {
  const layout = brokenStory('page');
  const story = updateFrameStoryText(layout.stories[0]!, 'XX FIRST SECOND');
  assert.equal(story.breaks![0]!.offset, 9);
  assert.deepEqual(updateFrameStoryText(story, 'FIRST SECOND').breaks, layout.stories[0]!.breaks);
  const collapsed = updateFrameStoryText({ id: 'x', name: 'X', text: 'abcdef', breaks: [{ offset: 1, kind: 'frame' }, { offset: 4, kind: 'page' }] }, 'aef');
  assert.equal(collapsed.breaks?.length, 1);
  const split = unlinkFrames(layout, 'one', 6, 'tail');
  const joined = linkFrames(split, 'one', 'two');
  assert.equal(joined.stories[0]!.text, 'FIRST SECOND');
  assert.deepEqual(joined.stories[0]!.breaks, layout.stories[0]!.breaks);
  const manuscript = createVersionedTestManuscript();
  manuscript.extensions = { ...manuscript.extensions, [FRAME_LAYOUT_EXTENSION]: layout };
  assert.deepEqual(parseOmiJson(serializeOmiJson(manuscript)).extensions![FRAME_LAYOUT_EXTENSION], layout);
});

test('break validation rejects invalid types, offsets and grapheme splits', () => {
  for (const breaks of [[{ offset: -1, kind: 'page' }], [{ offset: 2, kind: 'invalid' }], [{ offset: 2, kind: 'page' }, { offset: 1, kind: 'page' }], [{ offset: 1, kind: 'page' }]]) {
    const layout = brokenStory('page');
    layout.stories[0]!.text = '👩🏽‍💻 text';
    layout.stories[0]!.breaks = breaks as never;
    assert.throws(() => validateFrameLayout(layout), /story break/);
  }
});

test('any text story can grow independently using its continuation page style and shrink around other stories', () => {
  const layout = withFramePages(createFrameLayout());
  const wide = structuredClone(layout.pageStyles![0]!); wide.id = 'wide'; wide.widthMm = 240; wide.heightMm = 160;
  layout.pageStyles!.push(wide);
  layout.stories = [{ id: 'a', name: 'A', text: 'content '.repeat(900), autoContinue: true, continuationStyleId: 'wide' },
    { id: 'b', name: 'B', text: 'second '.repeat(300), autoContinue: true }];
  layout.frames = [frame('a-root', 0, 'a'), { ...frame('b-root', 0, 'b'), yMm: 70 }];
  const grown = paginateAutomaticFrameLayout(layout, measure);
  assert.ok(grown.page.count > 2);
  assert.equal(flowFrameStories(grown, measure).overflow.length, 0);
  const aFrame = grown.frames.find((item) => item.storyId === 'a' && item.autoGenerated)!;
  assert.equal(framePageStyle(grown, aFrame.page).id, 'wide');
  assert.equal(aFrame.widthMm, wide.widthMm - wide.margins.left - wide.margins.right);
  const before = grown.page.count;
  grown.stories[0]!.text = 'short';
  const shrunk = paginateAutomaticFrameLayout(grown, measure);
  assert.ok(shrunk.page.count < before);
  assert.equal(flowFrameStories(shrunk, measure).overflow.length, 0);
  assert.equal(shrunk.stories[1]!.text, layout.stories[1]!.text);
  validateFrameLayout(shrunk);
});

test('automatic continuation can be disabled without deleting text or placed pages', () => {
  const layout = createDefaultFlowFrameLayout();
  layout.stories[0]!.text = 'word '.repeat(20000);
  layout.stories[0]!.autoContinue = false;
  const result = paginateAutomaticFrameLayout(layout, measure);
  assert.equal(result.page.count, 1);
  assert.ok(flowFrameStories(result, measure).overflow.length);
});

test('the first note is reserved before expanding the remaining lines of a long paragraph', () => {
  for (const styled of [false, true]) {
    let expanded = 0, atFirstNote: number | undefined;
    const heights = new class extends Map<string, number> {
      override has(id: string) { atFirstNote ??= expanded; return super.has(id); }
    }([['start', 10], ['end', 10]]);
    const lines = Array.from({ length: 4000 }, (_, i) => ({
      top: 10 * i, height: 10, textOffset: 70 * i,
      get noteIds() { expanded++; return i === 0 ? ['start'] : i === 3999 ? ['end'] : undefined; },
    }));
    const layout = paginatePublicationBlocks([{ top: 0, height: 40_000, splittable: true, lines, noteIds: ['start', 'end'] }],
      100, 20, { heights, lineHeight: 5, separatorHeight: 0 }, styled ? metrics : undefined);
    assert.equal(atFirstNote, 1);
    assert.equal(expanded, lines.length);
    assert.deepEqual(layout.pageNotes!.flat().map(note => note.id), ['start', 'end']);
    assert.equal(layout.flowBreaks.at(-1)!.pageIndex, layout.pageCount - 1);
  }
});

test('long kept sections replay complete lines and can split after the note reservation changes', () => {
  const blocks: PublicationFlowBlock[] = [
    { top: 0, height: 70, sectionId: 'intro' },
    { top: 70, height: 150, sectionId: 'b', splittable: true, keepSectionTogether: true,
      lines: Array.from({ length: 150 }, (_, i) => ({ top: i, height: 1, textOffset: i, noteIds: i === 143 ? ['n'] : [] })),
      insertedPagesAfter: [{ id: 'p', styleId: 'plate' }] },
    { top: 220, height: 20, sectionId: 'c' },
  ];
  for (const height of [5, 80]) {
    const layout = paginatePublicationBlocks(blocks, 200, 20,
      { heights: new Map([['n', height]]), lineHeight: 5, separatorHeight: 0 },
      i => ({ bodyHeight: 200, bodyTop: 220 * i }));
    assert.deepEqual(layout.placements.map(p => p.pageIndex), height === 5 ? [0, 1, 3] : [0, 0, 3]);
    assert.deepEqual(layout.flowBreaks, height === 5 ? [] : [{ pageIndex: 1, blockIndex: 1, textOffset: 128, height: 22 }]);
    assert.deepEqual(layout.pageNotes!.flat(), [{ id: 'n', offset: 0, height }]);
    assert.deepEqual(layout.insertedPages, [{ pageIndex: 2, id: 'p', styleId: 'plate' }]);
    assert.equal(layout.sectionWarnings![0]!.reason, height === 5 ? 'moved' : 'continued');
  }
});

test('an oversized keep-with-next chain releases one block at a time until its tail fits', () => {
  for (const styled of [false, true]) {
    let reads = 0;
    const blocks = Array.from({ length: 1503 }, (_, i) => ({
      get top() { reads++; return 10 * i; }, height: 10, keepWithNext: i < 1502, noteIds: i === 0 ? ['start'] : [],
    }));
    const layout = paginatePublicationBlocks(blocks, 102, 18,
      { heights: new Map([['start', 10]]), lineHeight: 5, separatorHeight: 0 },
      styled ? i => ({ bodyHeight: 102, bodyTop: 120 * i }) : undefined);
    assert.equal(layout.pageCount, 151);
    assert.equal(layout.placements.length, blocks.length);
    assert.equal(layout.placements.at(-11)!.pageIndex, 149);
    assert.ok(layout.placements.slice(-10).every(placement => placement.pageIndex === 150));
    assert.ok(reads < 3 * blocks.length, 'the remaining chain should not be expanded again for every starting block');
  }
});

test('a section that fits a fresh page moves together; a longer section continues and reports its range', () => {
  const blocks: PublicationFlowBlock[] = [
    { sectionId: 'a', top: 0, height: 70 },
    { sectionId: 'b', top: 70, height: 20, keepSectionTogether: true },
    { sectionId: 'b', top: 90, height: 20, keepSectionTogether: true },
  ];
  const together = paginatePublicationBlocks(blocks, 100, 20, undefined, metrics);
  assert.deepEqual(together.placements.map((item) => item.pageIndex), [0, 1, 1]);
  assert.equal(together.sectionWarnings![0]!.reason, 'moved');
  blocks[1] = { sectionId: 'b', top: 70, height: 120, keepSectionTogether: true, splittable: true,
    lines: Array.from({ length: 6 }, (_, index) => ({ top: index * 20, height: 20, textOffset: index * 10 })) };
  blocks.splice(2);
  const continued = paginatePublicationBlocks(blocks, 100, 20, undefined, metrics);
  assert.equal(continued.sectionWarnings![0]!.reason, 'oversized');
  assert.ok(continued.flowBreaks.length > 0);
  assert.ok(publicationSectionFitWarnings(blocks, continued).some((issue) => issue.sectionId === 'b'));
});

test('keep-section respects footnote space rather than forcing a combined section through the footer', () => {
  const result = paginatePublicationBlocks([
    { sectionId: 'a', top: 0, height: 60 },
    { sectionId: 'b', top: 60, height: 20, keepSectionTogether: true, noteIds: ['note'] },
    { sectionId: 'b', top: 80, height: 20, keepSectionTogether: true },
  ], 100, 20, { heights: new Map([['note', 20]]), lineHeight: 10, separatorHeight: 5 }, metrics);
  assert.deepEqual(result.placements.map((item) => item.pageIndex), [0, 1, 1]);
  assert.equal(result.pageNotes![1]![0]!.id, 'note');
});

test('inserted pages reserve complete sheets before their block and deletion reflows without altering blocks', () => {
  const blocks: PublicationFlowBlock[] = [{ sectionId: 'a', top: 0, height: 20 },
    { sectionId: 'a', top: 20, height: 20, insertedPagesBefore: [{ id: 'blank', styleId: 'plate' }] }];
  const before = structuredClone(blocks);
  const called: unknown[] = [];
  const result = paginatePublicationBlocks(blocks, 100, 20, undefined, (index, section, style) => {
    if (style) called.push([index, section, style]);
    return metrics(index);
  });
  assert.equal(result.pageCount, 3);
  assert.equal(result.placements[1]!.pageIndex, 2);
  assert.deepEqual(result.insertedPages, [{ pageIndex: 1, id: 'blank', styleId: 'plate' }]);
  assert.deepEqual(called, [[1, undefined, 'plate']]);
  assert.deepEqual(blocks, before);
  delete blocks[1]!.insertedPagesBefore;
  assert.equal(paginatePublicationBlocks(blocks, 100, 20, undefined, metrics).pageCount, 1);
});

test('blank pages never absorb carried footnotes and multiple inserts at the first block have no phantom page', () => {
  const result = paginatePublicationBlocks([{ sectionId: 'a', top: 0, height: 20,
    insertedPagesBefore: [{ id: 'one' }, { id: 'two' }], noteIds: ['note'] }], 100, 20,
  { heights: new Map([['note', 150]]), lineHeight: 10, separatorHeight: 5 }, metrics);
  assert.deepEqual(result.insertedPages!.map((page) => page.pageIndex), [0, 1]);
  assert.equal(result.placements[0]!.pageIndex, 2);
  assert.equal(result.pageNotes![0], undefined);
  assert.equal(result.pageNotes![1], undefined);
  assert.equal(result.pageNotes!.flat().reduce((sum, note) => sum + note.height, 0), 150);
});

test('insertion anchors and section keep rules survive OMI but are removed from reusable page assignments', async () => {
  const manuscript = createVersionedTestManuscript();
  const blockId = manuscript.sections[0]!.blocks[0]!.id;
  const style = clonePublicationStyleTemplate();
  const master = capturePublicationPageStyle(style, 'plate', 'Plate'); master.page.width = 180;
  style.pageStyles = { version: 1, styles: [master], sections: [{ sectionId: manuscript.sections[0]!.id, startNewPage: false, keepTogether: true }], pages: [],
    insertions: [{ id: 'blank', beforeBlockId: blockId, styleId: 'plate' }, { id: 'orphan', beforeBlockId: 'removed-block' }] };
  validatePublicationPageStyles(style.pageStyles);
  assert.equal(resolvePublicationPageStyle(style, manuscript.sections, 0, undefined, 'plate').page.width, 180);
  style.pageStyles.pages = [{ from: style.page.pageNumberStart ?? 1, to: style.page.pageNumberStart ?? 1, styleId: 'plate' }];
  assert.equal(resolvePublicationPageStyle(style, manuscript.sections, 0, undefined, '').page.width, style.page.width);
  assert.equal(withoutPublicationPageAssignments(style).pageStyles?.insertions, undefined);
  const context = { style, identity: clonePublicationPublisherTemplate() };
  const html = await renderStyleBasedHtml(manuscript, resolvePublicationProfile(manuscript), 'print', context);
  assert.match(html, /data-omi-inserted-page="blank"/);
  assert.doesNotMatch(html, /<div[^>]*data-omi-inserted-page="orphan"/);
  assert.match(html, /@page omi_inserted_0\{size:180mm/);
  assert.match(html, /break-inside:avoid/);
  assert.doesNotMatch(await renderStyleBasedHtml(manuscript, resolvePublicationProfile(manuscript), 'html', context), /data-omi-inserted-page/);
  for (const tag of ['script', 'SCRIPT', 'ScRiPt']) {
    const malicious = structuredClone(style);
    malicious.pageStyles!.insertions = [{ id: `"><${tag} src=x>payload</${tag}>`, beforeBlockId: blockId }];
    const escaped = withInsertedPublicationPages(`<p data-omi-block-id="${blockId}">text</p>`, malicious);
    assert.doesNotMatch(escaped, /<script\b/i);
    assert.match(escaped, /&lt;/);
  }
  for (const invalid of [{ id: 'a', beforeBlockId: blockId, styleId: 'missing' }, { id: '', beforeBlockId: blockId }]) {
    const collection = structuredClone(style.pageStyles); collection.insertions = [invalid];
    assert.throws(() => validatePublicationPageStyles(collection));
  }
});

test('moving a study carries all descendants while notes, contributors and insertion anchors keep their identities', () => {
  const prior = useStudioStore.getState();
  try {
    const manuscript = createVersionedTestManuscript();
    const first = { id: 'first', title: 'First', blocks: [{ id: 'one', type: 'paragraph', content: 'First text' }] };
    const child = { id: 'child', title: 'Child', parentSectionId: 'first', blocks: [{ id: 'nested', type: 'paragraph', content: 'Nested text' }] };
    const second = { id: 'second', title: 'Second', blocks: [{ id: 'two', type: 'paragraph', content: 'Second text' }] };
    useStudioStore.getState().loadManuscript({ ...manuscript, sections: [first, child, second] });
    const style = clonePublicationStyleTemplate();
    style.pageStyles = { version: 1, styles: [], sections: [], pages: [], insertions: [{ id: 'blank', beforeBlockId: 'nested' }] };
    stageAppliedPublicationStyle(style);
    const before = useStudioStore.getState().manuscript;
    assert.equal(stageMoveSectionSibling('first', 1), true);
    const after = useStudioStore.getState().manuscript;
    assert.deepEqual(after.sections.map((item) => item.id), ['second', 'first', 'child']);
    assert.deepEqual(after.sections.find((item) => item.id === 'child')!.blocks, before.sections.find((item) => item.id === 'child')!.blocks);
    assert.deepEqual(after.annotations, before.annotations);
    assert.deepEqual(after.contributions, before.contributions);
    assert.deepEqual(after.extensions, before.extensions);
    assert.ok(useStudioStore.getState().pendingChangeSet);
  } finally { useStudioStore.setState(prior); }
});

test('note-heavy pagination retains all note fragments and reservation limits in both layout modes', () => {
  const heights = new Map(Array.from({ length: 300 }, (_, index) => ['note-' + index, (index % 11 + 1) * 5] as const));
  const blocks: PublicationFlowBlock[] = Array.from({ length: 300 }, (_, index) => ({
    sectionId: 'article', top: index * 12, height: 10,
    noteIds: ['note-' + index, ...(index > 0 ? ['note-' + (index - 1)] : [])],
  }));
  for (const styled of [false, true]) {
    for (const allowPageContinuation of [false, true]) {
      const result = paginatePublicationBlocks(blocks, 100, 20,
        { heights, lineHeight: 5, separatorHeight: 5, allowPageContinuation },
        styled ? metrics : undefined);
      const totals = new Map<string, number>();
      for (const fragments of result.pageNotes ?? []) {
        if (!fragments) continue;
        assert.ok(fragments.reduce((sum, item) => sum + item.height, 0) <= 50.0001);
        for (const fragment of fragments) {
          assert.equal(fragment.offset, totals.get(fragment.id) ?? 0);
          totals.set(fragment.id, fragment.offset + fragment.height);
        }
      }
      assert.deepEqual(totals, heights);
      assert.equal(result.placements.length, blocks.length);
    }
  }
});

test('complex pagination reuses only equivalent measured layouts and restores inserted page geometry', () => {
  const paginator = createIncrementalPublicationPaginator();
  const key = {};
  const blocks: PublicationFlowBlock[] = Array.from({ length: 300 }, (_, index) => ({
    sectionId: index < 150 ? 'a' : 'b', top: index * 18, height: 15,
    noteIds: index % 10 === 0 ? ['n' + index] : [],
    insertedPagesBefore: index === 150 ? [{ id: 'blank', styleId: 'plate' }] : undefined,
  }));
  const heights = new Map(Array.from({ length: 30 }, (_, i) => ['n' + i * 10, 70] as const));
  const geometry = (index: number, sectionId?: string, insertedStyleId?: string) => ({
    height: insertedStyleId === 'plate' ? 180 : sectionId === 'a' ? 120 : 140,
    bodyHeight: insertedStyleId === 'plate' ? 140 : sectionId === 'a' ? 80 : 100,
    topMargin: 20 + index % 2,
  });
  const notes = { heights, lineHeight: 5, separatorHeight: 5 };
  const run = (input: PublicationFlowBlock[], identity = key) => {
    const resolver = createPublicationPageMetricsResolver(geometry, 10, 20);
    const layout = paginator.paginate(input, 80, 40, notes, resolver.metrics, { key: identity, snapshot: resolver.snapshot, restore: resolver.restore });
    return { layout, state: resolver.snapshot(), resolver };
  };
  const first = run(blocks);
  const second = run(structuredClone(blocks));
  assert.strictEqual(second.layout, first.layout);
  assert.deepEqual(second.state, first.state);
  const inserted = second.layout.insertedPages![0]!;
  assert.equal(second.resolver.insertionStyles.get(inserted.pageIndex), 'plate');
  const expected = (input: PublicationFlowBlock[]) => paginatePublicationBlocks(input, 80, 40, notes, createPublicationPageMetricsResolver(geometry, 10, 20).metrics);
  heights.set('n0', 100);
  const changedNote = run(blocks);
  assert.notStrictEqual(changedNote.layout, first.layout);
  assert.deepEqual(changedNote.layout, expected(blocks));
  const changed = structuredClone(blocks);
  changed[150]!.insertedPagesBefore = [{ id: 'new', styleId: '' }];
  assert.deepEqual(run(changed).layout, expected(changed));
  assert.notStrictEqual(run(changed, {}).layout, run(changed).layout);
  paginator.clear();
  assert.deepEqual(run(blocks).layout, expected(blocks));
});

test('fixed geometry footnotes can reuse an unchanged layout, but never a changed note anchor', () => {
  const paginator = createIncrementalPublicationPaginator();
  const blocks: PublicationFlowBlock[] = [{ top: 0, height: 15, noteIds: ['a'] }, { top: 15, height: 20 }];
  const notes = { heights: new Map([['a', 60]]), lineHeight: 5, separatorHeight: 5 };
  const original = paginator.paginate(blocks, 100, 20, notes);
  assert.strictEqual(paginator.paginate(structuredClone(blocks), 100, 20, notes), original);
  const changed = [{ ...blocks[0]!, noteIds: [] }, { ...blocks[1]!, noteIds: ['a'] }];
  const next = paginator.paginate(changed, 100, 20, notes);
  assert.notStrictEqual(next, original);
  assert.deepEqual(next, paginatePublicationBlocks(changed, 100, 20, notes));
});

test('complex dirty-prefix pagination preserves carried notes and inserted masters after late edits', () => {
  for (const styled of [false, true]) {
    const paginator = createIncrementalPublicationPaginator();
    const key = {};
    const blocks: PublicationFlowBlock[] = Array.from({ length: 400 }, (_, i) => ({
      sectionId: 'section-' + Math.floor(i / 50), top: i * 24, height: 24,
      splittable: true, keepWithNext: i % 19 === 0,
      forcePageBreakBefore: i % 50 === 0,
      lines: [{ top: 0, height: 12, textOffset: 0, noteIds: i % 9 === 0 ? ['n' + i] : [] },
        { top: 12, height: 12, textOffset: 10 }],
      noteIds: i % 9 === 0 ? ['n' + i] : [],
      insertedPagesBefore: styled && i === 250 ? [{ id: 'plate-page', styleId: 'plate' }] : undefined,
    }));
    const heights = new Map(Array.from({ length: 45 }, (_, i) => ['n' + i * 9, 70 + (i % 4) * 15] as const));
    const notes = { heights, lineHeight: 5, separatorHeight: 5 };
    const geometry = (_index: number, section?: string, style?: string) => ({
      height: style === 'plate' ? 210 : section === 'section-3' ? 150 : 130,
      bodyHeight: style === 'plate' ? 170 : section === 'section-3' ? 110 : 90,
      topMargin: 20,
    });
    const run = (input: PublicationFlowBlock[], cold = false) => {
      const resolver = createPublicationPageMetricsResolver(geometry, 10, 20);
      const options = styled ? { key, snapshot: resolver.snapshot, restore: resolver.restore } : undefined;
      const metrics = styled ? resolver.metrics : undefined;
      const layout = cold ? paginatePublicationBlocks(input, 90, 40, notes, metrics)
        : paginator.paginate(input, 90, 40, notes, metrics, options);
      return { layout, state: resolver.snapshot() };
    };
    const first = run(blocks);
    assert.deepEqual(first, run(blocks, true));
    const changed = blocks.map((block, i) => i === 350 ? { ...block, height: 36, lines: [...block.lines!, { top: 24, height: 12, textOffset: 20 }] } : i > 350 ? { ...block, top: block.top + 12 } : block);
    heights.set('n351', 180);
    const second = run(changed);
    assert.deepEqual(second, run(changed, true));
    assert.strictEqual(second.layout.placements[0], first.layout.placements[0]);
    assert.notStrictEqual(second.layout.placements[350], first.layout.placements[350]);
    // A changed early note invalidates every checkpoint after its anchor.
    heights.set('n0', 190);
    const third = run(changed);
    assert.deepEqual(third, run(changed, true));
    assert.notStrictEqual(third.layout.placements[0], second.layout.placements[0]);
    for (const input of [changed.slice(0, 310), changed.slice(0, 20), [...changed, { top: 9612, height: 12 }], changed]) {
      assert.deepEqual(run(input), run(input, true));
    }
  }
});

test('complex prefix cache invalidates when a previously missing early footnote becomes measurable', () => {
  const paginator = createIncrementalPublicationPaginator();
  const blocks: PublicationFlowBlock[] = Array.from({ length: 120 }, (_, i) => ({
    top: i * 15, height: 15, noteIds: i === 0 ? ['missing'] : i === 100 ? ['late'] : [],
  }));
  const notes = { heights: new Map([['late', 80]]), lineHeight: 5, separatorHeight: 5 };
  const original = paginator.paginate(blocks, 100, 20, notes);
  notes.heights.set('missing', 100);
  const next = paginator.paginate(blocks, 100, 20, notes);
  assert.notStrictEqual(next.placements[0], original.placements[0]);
  assert.deepEqual(next, paginatePublicationBlocks(blocks, 100, 20, notes));
});

test('worker-safe pagination engine produces the same styled page layout and compact hierarchy', () => {
  const style = clonePublicationStyleTemplate();
  style.pageStyles = { version: 1, styles: [], sections: [], pages: [] };
  const source = [{ id: 's', title: 'Private body title', blocks: [{ id: 'p', type: 'paragraph' as const, content: 'Private manuscript body' }] }];
  const sections = publicationWorkerSections(source);
  assert.equal(sections[0]?.title, '');
  assert.deepEqual(sections[0]?.blocks, []);
  const config = { style, sections, scale: 1, pageGap: 20, topMargin: 20, usablePageHeight: 100, pageOverhead: 40 };
  const engine = createPublicationPaginationEngine(config);
  const blocks: PublicationFlowBlock[] = [{ sectionId: 's', top: 0, height: 50, noteIds: ['a'] },
    { sectionId: 's', top: 50, height: 60, insertedPagesBefore: [{ id: 'blank' }] }];
  const notes = { heights: new Map([['a', 80]]), lineHeight: 5, separatorHeight: 5 };
  const resolver = createPublicationPageMetricsResolver((index, section, inserted) =>
    canvasPageGeometry(resolvePublicationPageStyle(style, sections, index, section, inserted), config.scale), config.pageGap, config.topMargin);
  const expected = paginatePublicationBlocks(blocks, 100, 40, notes, resolver.metrics);
  const actual = engine(blocks, notes);
  assert.deepEqual(actual.layout, expected);
  assert.deepEqual(actual.metricsState, resolver.snapshot());
  assert.strictEqual(engine(structuredClone(blocks), notes).layout, actual.layout);
});

test('publication worker client reuses one worker and falls back on failure or cancellation', async () => {
  const style = clonePublicationStyleTemplate();
  const config = { style, sections: [], scale: 1, pageGap: 20, topMargin: 20, usablePageHeight: 100, pageOverhead: 40 };
  const engine = createPublicationPaginationEngine(config);
  let configured = 0, created = 0, terminated = 0, fail = false, hang = false;
  const factory = (): PublicationWorkerPort => {
    created += 1;
    const port: PublicationWorkerPort = {
      onmessage: null, onerror: null, onmessageerror: null,
      postMessage(message: PublicationWorkerRequest) {
        if (message.kind === 'configure') { configured += 1; return; }
        if (message.kind === 'clear') { engine.clear(); return; }
        assert.equal(message.kind, 'paginate');
        if (hang) return;
        const response: PublicationWorkerResponse = fail ? { id: message.id, failed: true }
          : { id: message.id, result: engine(message.blocks, message.footnotes, message.budgetBytes) };
        queueMicrotask(() => port.onmessage?.({ data: response } as MessageEvent<PublicationWorkerResponse>));
      },
      terminate() { terminated += 1; },
    };
    return port;
  };
  const client = createPublicationPaginationWorkerClient(config, factory, 100);
  const blocks = [{ top: 0, height: 30 }];
  const notes = { heights: new Map<string, number>(), lineHeight: 5, separatorHeight: 5 };
  assert.deepEqual(await client.paginate(blocks, notes), engine(blocks, notes));
  assert.ok(await client.paginate(blocks, notes));
  assert.equal(created, 1); assert.equal(configured, 1);
  fail = true;
  assert.equal(await client.paginate(blocks, notes), null);
  assert.equal(terminated, 1);
  assert.equal(await client.paginate(blocks, notes), null);
  const cancelled = createPublicationPaginationWorkerClient(config, factory, 100);
  hang = true;
  const pending = cancelled.paginate(blocks, notes);
  cancelled.close();
  assert.equal(await pending, null);
  const unavailable = createPublicationPaginationWorkerClient(config, () => { throw new Error('Worker unavailable'); });
  assert.equal(await unavailable.paginate(blocks, notes), null);
});

test('packed pagination keeps fractional measurements, flow rules and note anchors across a real transfer', () => {
  const blocks: PublicationFlowBlock[] = Array.from({ length: 300 }, (_, i) => ({
    top: i * 72.125, height: 72.125, sectionId: i < 160 ? 's' : 'next', splittable: true, leadingHeight: 18.03125,
    lines: Array.from({ length: 4 }, (_, j) => ({ top: 18.03125 * j, height: 18.03125, textOffset: 70001 * j })),
  }));
  blocks[0] = { top: 0, height: 72.125, lines: [], keepWithNext: true, splittable: false };
  blocks[1] = { ...blocks[1]!, leadingHeight: 0, noteIds: ['a'], keepTogether: true, lines: undefined };
  blocks[2]!.lines![3]!.noteIds = ['b', 'a', 'c'];
  blocks[3]!.lines![0]!.noteIds = ['c'];
  blocks[14]!.insertedPagesBefore = [{ id: 'recto', styleId: 'special' }, { id: 'blank' }];
  blocks[15]!.insertedPagesAfter = [{ id: 'verso' }];
  blocks[17]!.forcePageBreakBefore = true;
  blocks[18]!.forcePageBreakBefore = false;
  blocks[19]!.keepWithNext = true;
  for (let i = 159; i <= 161; i++) {
    blocks[i]!.keepSectionId = 'group';
    blocks[i]!.keepSectionTogether = true;
  }
  const original = structuredClone(blocks);
  const packet = packPublicationBlocks(blocks)!;
  assert.ok(packet.properties.size < 30);
  assert.equal(packet.lineNotes.size, 2);
  const received = structuredClone(packet, { transfer: [packet.geometry.buffer] });
  assert.equal(packet.geometry.byteLength, 0);
  assert.deepEqual(blocks, original);
  const decoded = unpackPublicationBlocks(received);
  // Compare every known field, ignoring only absent vs explicitly undefined keys.
  const defined = (entry: object) => Object.fromEntries(Object.entries(entry).filter(([, value]) => value !== undefined));
  const normalize = (block: PublicationFlowBlock) => defined({ ...block, lines: block.lines?.map(defined) });
  assert.deepEqual(decoded.map(normalize), blocks.map(normalize));
  const style = clonePublicationStyleTemplate();
  style.pageStyles = { version: 1, styles: [], sections: [], pages: [] };
  const notes = { heights: new Map([['a', 60], ['b', 500], ['c', 35]]), lineHeight: 10, separatorHeight: 5 };
  for (const styled of [true, false]) {
    const config = { style: styled ? style : clonePublicationStyleTemplate(), sections: [],
      scale: 1, pageGap: 20, topMargin: 20, usablePageHeight: 100, pageOverhead: 40 };
    assert.deepEqual(createPublicationPaginationEngine(config)(decoded, notes, 0),
      createPublicationPaginationEngine(config)(blocks, notes, 0));
  }
});

test('pagination packets bound temporary geometry and metadata and reject corrupt dimensions', () => {
  const line = { top: 0, height: 20, textOffset: 0 };
  const block = { top: 0, height: 20, lines: [line] };
  const blocks = Array<PublicationFlowBlock>(300).fill(block);
  const packet = packPublicationBlocks(blocks)!;
  assert.equal(packet.properties.size, 1);
  assert.throws(() => unpackPublicationBlocks({ ...packet, blockCount: 299 }), /trailing/);
  assert.throws(() => unpackPublicationBlocks({ ...packet, geometry: packet.geometry.subarray(0, -1) }), /line count/);
  assert.throws(() => unpackPublicationBlocks({ ...packet, properties: new Map() }), /geometry/);
  for (const invalid of [-2, 1.5, Infinity, NaN, Number.MAX_SAFE_INTEGER]) {
    packet.geometry[2] = invalid;
    assert.throws(() => unpackPublicationBlocks(packet), /line count/);
  }
  // The repeated references keep these fixtures small even at the limits.
  blocks[0] = { ...block, lines: Array(350_000).fill(line) };
  assert.equal(packPublicationBlocks(blocks), undefined);
  blocks[0] = { ...block, lines: Array(16_384).fill({ ...line, noteIds: ['n'] }) };
  assert.equal(packPublicationBlocks(blocks), undefined);
});

test('worker transfers only fresh geometry and can still paginate locally after a failed response', async () => {
  const config = { style: clonePublicationStyleTemplate(), sections: [], scale: 1, pageGap: 20,
    topMargin: 20, usablePageHeight: 100, pageOverhead: 40 };
  const blocks = Array.from({ length: 300 }, (_, i) => ({ top: i * 20, height: 20, splittable: true,
    lines: [{ top: 0, height: 20, textOffset: 0, noteIds: i === 150 ? ['note'] : undefined }] }));
  const notes = { heights: new Map([['note', 30]]), lineHeight: 5, separatorHeight: 5 };
  const engine = createPublicationPaginationEngine(config);
  const expected = engine(blocks, notes, 0);
  const requests: PublicationWorkerRequest[] = [];
  let transferred = false;
  const port: PublicationWorkerPort = {
    onmessage: null, onerror: null, onmessageerror: null, terminate() {},
    postMessage(data, transfer) {
      if (data.kind !== 'paginate-packed') return;
      requests.push(structuredClone(data, { transfer }));
      transferred = transfer?.length === 1 && data.packet.geometry.byteLength === 0;
      queueMicrotask(() => port.onmessage?.({ data: { id: data.id, failed: true } } as MessageEvent<PublicationWorkerResponse>));
    },
  };
  const client = createPublicationPaginationWorkerClient(config, () => port, 250);
  const pending = client.paginate(blocks, notes, 0);
  assert.equal(await client.paginate(blocks, notes), null);
  assert.equal(await pending, null);
  assert.equal(requests.length, 1);
  assert.equal(transferred, true);
  const request = requests[0]!;
  assert.equal(request.kind, 'paginate-packed');
  assert.equal(request.budgetBytes, 0);
  assert.deepEqual(engine(unpackPublicationBlocks(request.packet), request.footnotes, 0), expected);
  assert.equal(client.available, false);
  assert.deepEqual(engine(blocks, notes, 0), expected);
});

test('fixed-page pagination stops when the unchanged suffix has identical carried state', () => {
  const paginator = createIncrementalPublicationPaginator();
  const blocks: PublicationFlowBlock[] = Array.from({ length: 1000 }, (_, index) => ({
    top: index * 20, height: 20, splittable: false,
    lines: [{ top: 0, height: 20, textOffset: 0 }],
  }));
  const first = paginator.paginate(blocks, 100, 20);
  const changed = blocks.map((block, index) => index === 500 ? { ...block, lines: [{ top: 0, height: 20, textOffset: 2 }] } : block);
  const second = paginator.paginate(changed, 100, 20);
  assert.deepEqual(second, paginatePublicationBlocks(changed, 100, 20));
  assert.notStrictEqual(second.placements[500], first.placements[500]);
  assert.strictEqual(second.placements[501], first.placements[501]);
  assert.strictEqual(second.placements[999], first.placements[999]);
  const moved = changed.map((block, index) => index === 500 ? { ...block, height: 40 } : index > 500 ? { ...block, top: block.top + 20 } : block);
  assert.deepEqual(paginator.paginate(moved, 100, 20), paginatePublicationBlocks(moved, 100, 20));
  assert.deepEqual(paginator.paginate(changed, 130, 30), paginatePublicationBlocks(changed, 130, 30));
});

test('adaptive pagination budget releases optional snapshots without changing output', () => {
  const blocks: PublicationFlowBlock[] = Array.from({ length: 300 }, (_, i) => ({ top: i * 20, height: 20, noteIds: i === 10 ? ['n'] : [] }));
  const notes = { heights: new Map([['n', 120]]), lineHeight: 5, separatorHeight: 5 };
  for (const withNotes of [false, true]) {
    const paginator = createIncrementalPublicationPaginator();
    const footnotes = withNotes ? notes : undefined;
    const expected = paginatePublicationBlocks(blocks, 100, 20, footnotes);
    const first = paginator.paginate(blocks, 100, 20, footnotes);
    assert.strictEqual(paginator.paginate(blocks, 100, 20, footnotes), first);
    paginator.setBudget(0);
    const cold = paginator.paginate(blocks, 100, 20, footnotes);
    assert.notStrictEqual(cold, first);
    assert.notStrictEqual(paginator.paginate(blocks, 100, 20, footnotes), cold);
    assert.deepEqual(cold, expected);
    paginator.setBudget(1024);
    assert.notStrictEqual(paginator.paginate(blocks, 100, 20, footnotes), paginator.paginate(blocks, 100, 20, footnotes));
    paginator.setBudget(8 * 1024 * 1024);
    const warm = paginator.paginate(blocks, 100, 20, footnotes);
    assert.strictEqual(paginator.paginate(blocks, 100, 20, footnotes), warm);
    assert.deepEqual(warm, expected);
  }
});

test('structural cancellation releases a busy pagination worker and restarts without disabling it', async () => {
  const config = { style: clonePublicationStyleTemplate(), sections: [], scale: 1, pageGap: 20, topMargin: 20, usablePageHeight: 100, pageOverhead: 40 };
  const engine = createPublicationPaginationEngine(config);
  const ports: PublicationWorkerPort[] = [];
  let terminated = 0;
  let request: Extract<PublicationWorkerRequest, { kind: 'paginate' }> | undefined;
  const client = createPublicationPaginationWorkerClient(config, () => {
    const port: PublicationWorkerPort = {
      onmessage: null, onerror: null, onmessageerror: null,
      postMessage(message) { if (message.kind === 'paginate') request = message; },
      terminate() { terminated++; },
    };
    ports.push(port);
    return port;
  });
  const blocks = [{ top: 0, height: 30 }];
  const notes = { heights: new Map<string, number>(), lineHeight: 5, separatorHeight: 5 };
  const first = client.paginate(blocks, notes);
  const staleError = ports[0]!.onerror!;
  client.cancelPending();
  assert.equal(await first, null);
  assert.equal(terminated, 1);
  assert.equal(client.available, true);
  const second = client.paginate(blocks, notes);
  assert.equal(ports.length, 2);
  staleError(new Event('error'));
  assert.equal(client.available, true);
  const current = request!;
  ports[1]!.onmessage!({ data: { id: current.id, result: engine(current.blocks, current.footnotes) } } as MessageEvent<PublicationWorkerResponse>);
  assert.deepEqual(await second, engine(blocks, notes));
  client.cancelPending();
  assert.equal(terminated, 1);
  client.close();
  assert.equal(terminated, 2);
});

test('fixed pagination reuses an aligned suffix after zero-height insertion and deletion', () => {
  const paginator = createIncrementalPublicationPaginator();
  const blocks: PublicationFlowBlock[] = Array.from({ length: 120 }, (_, index) => ({
    top: index * 30, height: 30, splittable: true,
    lines: [{ top: 0, height: 15, textOffset: 0 }, { top: 15, height: 15, textOffset: 5 }],
  }));
  const first = paginator.paginate(blocks, 100, 20);
  const inserted = [...blocks.slice(0, 40), { top: blocks[40]!.top, height: 0 }, ...blocks.slice(40)];
  const second = paginator.paginate(inserted, 100, 20);
  assert.deepEqual(second, paginatePublicationBlocks(inserted, 100, 20));
  assert.strictEqual(second.placements[100], first.placements[99]);
  assert.ok(second.flowBreaks.some(point => point.blockIndex > 40));
  const third = paginator.paginate(blocks, 100, 20);
  assert.deepEqual(third, paginatePublicationBlocks(blocks, 100, 20));
  assert.strictEqual(third.placements[99], second.placements[100]);
  const edited = blocks.map((block, index) => index === 90 ? { ...block, lines: [{ top: 0, height: 30, textOffset: 0 }] } : block);
  assert.deepEqual(paginator.paginate(edited, 100, 20), paginatePublicationBlocks(edited, 100, 20));
});

test('reducing pagination cache budget retains snapshots that still fit', () => {
  const blocks: PublicationFlowBlock[] = Array.from({ length: 300 }, (_, i) => ({
    top: i * 20, height: 20, noteIds: i === 10 ? ['n'] : [],
  }));
  const notes = { heights: new Map([['n', 120]]), lineHeight: 5, separatorHeight: 5 };
  for (const footnotes of [undefined, notes]) {
    const paginator = createIncrementalPublicationPaginator();
    const first = paginator.paginate(blocks, 100, 20, footnotes);
    paginator.setBudget(4 * 1024 * 1024);
    assert.strictEqual(paginator.paginate(blocks, 100, 20, footnotes), first);
    paginator.setBudget(1024);
    const cold = paginator.paginate(blocks, 100, 20, footnotes);
    assert.notStrictEqual(cold, first);
    assert.deepEqual(cold, first);
    paginator.setBudget(4 * 1024 * 1024);
    const warm = paginator.paginate(blocks, 100, 20, footnotes);
    assert.strictEqual(paginator.paginate(blocks, 100, 20, footnotes), warm);
  }
});

test('unreferenced note changes retain layout but table-row note changes invalidate it', () => {
  const blocks: PublicationFlowBlock[] = Array.from({ length: 120 }, (_, i) => ({
    top: i * 30, height: 30, splittable: true,
    lines: [{ top: 0, height: 15, textOffset: 0, noteIds: i === 75 ? ['row-note'] : [] },
      { top: 15, height: 15, textOffset: 1 }],
  }));
  const notes = { heights: new Map([['row-note', 20], ['unused', 30]]), lineHeight: 5, separatorHeight: 5 };
  const paginator = createIncrementalPublicationPaginator();
  const first = paginator.paginate(blocks, 100, 20, notes);
  notes.heights.set('unused', 900);
  notes.heights.set('another-unused', 500);
  assert.strictEqual(paginator.paginate(blocks, 100, 20, notes), first);
  notes.heights.set('row-note', 160);
  const updated = paginator.paginate(blocks, 100, 20, notes);
  assert.notStrictEqual(updated, first);
  assert.deepEqual(updated, paginatePublicationBlocks(blocks, 100, 20, notes));
  notes.heights.delete('row-note');
  const removed = paginator.paginate(blocks, 100, 20, notes);
  assert.notStrictEqual(removed, updated);
  assert.deepEqual(removed, paginatePublicationBlocks(blocks, 100, 20, notes));
  notes.heights.set('row-note', 20);
  assert.deepEqual(paginator.paginate(blocks, 100, 20, notes), first);
});

test('background pagination releases idle workers and lets active results finish before release', async () => {
  const config = { style: clonePublicationStyleTemplate(), sections: [], scale: 1, pageGap: 20, topMargin: 20, usablePageHeight: 100, pageOverhead: 40 };
  const engine = createPublicationPaginationEngine(config);
  const ports: PublicationWorkerPort[] = [];
  let terminated = 0;
  let request: Extract<PublicationWorkerRequest, { kind: 'paginate' }> | undefined;
  const client = createPublicationPaginationWorkerClient(config, () => {
    const port: PublicationWorkerPort = {
      onmessage: null, onerror: null, onmessageerror: null,
      postMessage(message) { if (message.kind === 'paginate') request = message; },
      terminate() { terminated++; },
    };
    ports.push(port);
    return port;
  });
  const blocks = [{ top: 0, height: 30 }];
  const notes = { heights: new Map<string, number>(), lineHeight: 5, separatorHeight: 5 };
  const complete = () => {
    const current = request!;
    const result = engine(current.blocks, current.footnotes);
    ports.at(-1)!.onmessage!({ data: { id: current.id, result } } as MessageEvent<PublicationWorkerResponse>);
    return result;
  };
  const first = client.paginate(blocks, notes);
  client.setBackgrounded(true);
  assert.equal(terminated, 0);
  assert.deepEqual(await Promise.all([first, complete()]), [engine(blocks, notes), engine(blocks, notes)]);
  assert.equal(terminated, 1);
  assert.equal(client.available, true);
  const second = client.paginate(blocks, notes, 0);
  client.setBackgrounded(false);
  const expected = complete();
  assert.deepEqual(await second, expected);
  assert.equal(terminated, 1);
  client.setBackgrounded(true);
  assert.equal(terminated, 2);
  client.setBackgrounded(false);
  const third = client.paginate(blocks, notes);
  const latest = complete();
  assert.deepEqual(await third, latest);
  assert.equal(ports.length, 3);
  client.close();
  assert.equal(terminated, 3);
});

test('offset-only edits reuse complex pages and update continuation anchors in every later checkpoint', () => {
  for (const styled of [false, true]) {
    const paginator = createIncrementalPublicationPaginator();
    const key = {};
    const geometry = (index: number, section?: string, inserted?: string) => ({
      height: inserted ? 170 : section === 'b' ? 140 : 120,
      bodyHeight: inserted ? 130 : section === 'b' ? 100 : 80, topMargin: 20 + index % 2,
    });
    const blocks: PublicationFlowBlock[] = Array.from({ length: 160 }, (_, i) => ({
      top: i * 120, height: 120, sectionId: i < 80 ? 'a' : 'b', splittable: true,
      insertedPagesBefore: i === 80 ? [{ id: 'plate', styleId: 'wide' }] : undefined,
      keepWithNext: i % 17 === 0,
      lines: Array.from({ length: 12 }, (_, line) => ({ top: line * 10, height: 10, textOffset: line * 60,
        noteIds: line === 1 && i % 10 === 0 ? ['n' + i] : [] })),
    }));
    const notes = { heights: new Map(Array.from({ length: 16 }, (_, i) => ['n' + i * 10, 105] as const)),
      lineHeight: 5, separatorHeight: 5 };
    const run = (input: PublicationFlowBlock[], cold = false) => {
      const resolver = createPublicationPageMetricsResolver(geometry, 10, 20);
      const metrics = styled ? resolver.metrics : undefined;
      const layout = cold ? paginatePublicationBlocks(input, 80, 40, notes, metrics)
        : paginator.paginate(input, 80, 40, notes, metrics, styled ? { key, snapshot: resolver.snapshot, restore: resolver.restore } : undefined);
      return { layout, state: resolver.snapshot() };
    };
    const original = run(blocks);
    const before = structuredClone(original);
    const edited = structuredClone(blocks);
    for (const i of [0, 60, 137]) {
      for (const line of edited[i]!.lines!) if (line.textOffset) line.textOffset += 3;
    }
    const next = run(edited);
    assert.deepEqual(next, run(edited, true));
    assert.deepEqual(original, before);
    assert.notDeepEqual(next.layout.flowBreaks, original.layout.flowBreaks);
    assert.strictEqual(next.layout.placements, original.layout.placements);
    assert.strictEqual(next.layout.pageNotes, original.layout.pageNotes);
    assert.strictEqual(next.layout.pageSectionIds, original.layout.pageSectionIds);
    assert.strictEqual(run(structuredClone(edited)).layout, next.layout);
    // A real late reflow must resume with the new early character offsets.
    notes.heights.set('n150', 195);
    const reflow = run(edited);
    assert.deepEqual(reflow, run(edited, true));
    assert.strictEqual(reflow.layout.placements[0], next.layout.placements[0]);
    assert.notStrictEqual(reflow.layout.placements[150], next.layout.placements[150]);
  }
});

test('equal line tops cannot hide a change to the selected footnote anchor', () => {
  const paginator = createIncrementalPublicationPaginator();
  const blocks = [{ top: 0, height: 80, splittable: true, lines: [
    { top: 0, height: 40, textOffset: 0 },
    { top: 40, height: 40, textOffset: 10, noteIds: ['a'] },
    { top: 40, height: 40, textOffset: 11, noteIds: ['b'] },
  ] }];
  const notes = { heights: new Map([['a', 10], ['b', 100]]), lineHeight: 5, separatorHeight: 5 };
  const first = paginator.paginate(blocks, 100, 10, notes);
  const edited = structuredClone(blocks);
  edited[0]!.lines[1]!.textOffset = 12;
  const next = paginator.paginate(edited, 100, 10, notes);
  assert.notDeepEqual(next.pageNotes, first.pageNotes);
  assert.deepEqual(next, paginatePublicationBlocks(edited, 100, 10, notes));
});

test('offset reuse rejects moved notes, ambiguous rows, changed dimensions and stale checkpoints', () => {
  const blocks: PublicationFlowBlock[] = Array.from({ length: 120 }, (_, i) => ({
    top: i * 100, height: 100, splittable: true,
    lines: Array.from({ length: 5 }, (_, j) => ({ top: j * 20, height: 20, textOffset: j * 30,
      noteIds: j === 1 && i === 90 ? ['note'] : [] })),
  }));
  const notes = { heights: new Map([['note', 55]]), lineHeight: 5, separatorHeight: 5 };
  for (const change of ['anchor', 'height', 'offset', 'line', 'policy', 'budget']) {
    const paginator = createIncrementalPublicationPaginator();
    const original = paginator.paginate(blocks, 80, 10, notes);
    const input = structuredClone(blocks);
    const currentNotes = { ...notes, heights: new Map(notes.heights), allowPageContinuation: change === 'policy' ? false : undefined };
    input[0]!.lines![3]!.textOffset++;
    const lines = input[90]!.lines!;
    if (change === 'anchor') { lines[1]!.noteIds = []; lines[4]!.noteIds = ['note']; }
    if (change === 'height') currentNotes.heights.set('note', 170);
    if (change === 'offset') lines[3]!.textOffset = lines[2]!.textOffset;
    if (change === 'line') lines[4]!.height += 3;
    if (change === 'budget') paginator.setBudget(0);
    const next = paginator.paginate(input, 80, 10, currentNotes);
    assert.deepEqual(next, paginatePublicationBlocks(input, 80, 10, currentNotes), change);
    assert.notStrictEqual(next.placements, original.placements, change);
    assert.deepEqual(paginator.paginate(blocks, 80, 10, notes), original, change);
  }
});

test('a local reflow rejoins unchanged pages and carries the revised prefix into later edits', () => {
  for (const styled of [false, true]) {
    const key = {}, paginator = createIncrementalPublicationPaginator();
    const geometry = (index: number, section?: string, inserted?: string) => ({
      height: inserted ? 180 : section === 'b' ? 160 : 140, topMargin: 20 + index % 2,
      bodyHeight: inserted ? 140 : section === 'b' ? 120 : 100,
    });
    const blocks: PublicationFlowBlock[] = Array.from({ length: 160 }, (_, i) => ({
      top: 20 * i, height: 20, sectionId: i < 80 ? 'a' : 'b', splittable: i === 2 || i >= 10,
      noteIds: i === 0 ? ['n0'] : [],
      forcePageBreakBefore: i % 10 === 0,
      insertedPagesBefore: i === 80 ? [{ id: 'plate', styleId: 'wide' }] : undefined,
      lines: [{ top: 0, height: 10, textOffset: 0, noteIds: i % 40 === 0 ? ['n' + i] : [] },
        { top: 10, height: 10, textOffset: 10 }],
    }));
    const notes = { heights: new Map([['n0', 10], ['n40', 75], ['n80', 110], ['n120', 25]]),
      lineHeight: 5, separatorHeight: 5 };
    const run = (input: PublicationFlowBlock[]) => {
      const current = createPublicationPageMetricsResolver(geometry, 10, 20);
      const reference = createPublicationPageMetricsResolver(geometry, 10, 20);
      const actual = paginator.paginate(input, 100, 40, notes, styled ? current.metrics : undefined,
        styled ? { key, snapshot: current.snapshot, restore: current.restore } : undefined);
      assert.deepEqual(actual, paginatePublicationBlocks(input, 100, 40, notes, styled ? reference.metrics : undefined));
      assert.deepEqual(current.snapshot(), reference.snapshot());
      return actual;
    };
    const first = run(blocks);
    const original = structuredClone(first);
    notes.heights.set('n0', 20);
    const changed = run(structuredClone(blocks));
    assert.deepEqual(first, original);
    assert.notDeepEqual(changed.pageNotes![0], first.pageNotes![0]);
    assert.notEqual(changed.placements[3]!.pageIndex, first.placements[3]!.pageIndex);
    assert.notStrictEqual(changed.placements[0], first.placements[0]);
    assert.strictEqual(changed.placements[40], first.placements[40]);
    assert.strictEqual(changed.placements[159], first.placements[159]);
    const lines = structuredClone(blocks);
    lines[2]!.lines![0]!.height = 13;
    lines[2]!.lines![1]!.top = 13;
    lines[2]!.lines![1]!.height = 7;
    const edited = run(lines);
    assert.notStrictEqual(edited.placements[2], changed.placements[2]);
    assert.strictEqual(edited.placements[159], changed.placements[159]);
    // The next pass must resume from the refreshed checkpoint, not a stale
    // copy of the note fragments that preceded the earlier join.
    const late = structuredClone(lines);
    late[149]!.forcePageBreakBefore = true;
    const resumed = run(late);
    assert.strictEqual(resumed.placements[119], edited.placements[119]);
    assert.notStrictEqual(resumed.placements[149], edited.placements[149]);
    notes.heights.set('n0', 1500);
    const overflow = run(late);
    assert.notStrictEqual(overflow.placements[159], resumed.placements[159]);
    paginator.setBudget(0);
    assert.notStrictEqual(run(late).placements[159], overflow.placements[159]);
  }
});

test('a different future fragment delays reuse even if the current note reservation is identical', () => {
  const blocks = Array.from({ length: 160 }, (_, i) => ({
    top: 10 * i, height: 10, forcePageBreakBefore: i % 4 === 0,
    lines: [{ top: 0, height: 10, textOffset: 0, noteIds: i === 39 ? ['early'] : i === 125 ? ['late'] : [] }],
    splittable: true,
  }));
  const notes = { heights: new Map([['early', 105], ['late', 10]]), lineHeight: 5, separatorHeight: 5 };
  const paginator = createIncrementalPublicationPaginator();
  const run = () => {
    const result = paginator.paginate(structuredClone(blocks), 100, 40, notes);
    assert.deepEqual(result, paginatePublicationBlocks(blocks, 100, 40, notes));
    return result;
  };
  const first = run();
  notes.heights.set('early', 130);
  const second = run();
  assert.notStrictEqual(second.placements[40], first.placements[40]);
  assert.strictEqual(second.placements[80], first.placements[80]);
  notes.heights.set('early', 105);
  notes.heights.set('late', 20);
  const third = run();
  assert.notStrictEqual(third.placements[159], second.placements[159]);
});

test('a document truncated at a checkpoint has no suffix beyond its last block', () => {
  const all = Array.from({ length: 160 }, (_, i) => ({ height: 10, top: i * 10, noteIds: i === 0 ? ['a'] : [] }));
  const short = all.slice(0, 120);
  const edited = short.map((block, i) => i === 119 ? { ...block, height: 50 } : block);
  const notes = { lineHeight: 5, separatorHeight: 5, heights: new Map([['a', 10]]) };
  for (const styled of [false, true]) {
    const paginator = createIncrementalPublicationPaginator(), key = {};
    for (const input of [all, short, edited, short, all]) {
      const current = createPublicationPageMetricsResolver(() => ({ height: 120, bodyHeight: 100, topMargin: 10 }), 0, 10);
      const result = paginator.paginate(input, 100, 20, notes, styled ? current.metrics : undefined,
        styled ? { key, snapshot: current.snapshot, restore: current.restore } : undefined);
      assert.deepEqual(result, paginatePublicationBlocks(input, 100, 20, notes, styled ? metrics : undefined));
    }
  }
});

test('styled reflow respects a new keep chain across a former boundary and refreshes section warnings', () => {
  const key = {}, paginator = createIncrementalPublicationPaginator();
  const blocks: PublicationFlowBlock[] = Array.from({ length: 160 }, (_, i) => ({
    top: 20 * i, height: 20, sectionId: i < 10 ? 'intro' : 'body', forcePageBreakBefore: i % 10 === 0,
    insertedPagesAfter: i === 125 ? [{ id: 'ad', styleId: 'plate' }] : undefined,
  }));
  const run = (input: PublicationFlowBlock[]) => {
    const geometry = (index: number, _section?: string, inserted?: string) =>
      ({ height: inserted ? 180 : 140, bodyHeight: 100, topMargin: 20 + index % 2 });
    const current = createPublicationPageMetricsResolver(geometry, 10, 20);
    const cold = createPublicationPageMetricsResolver(geometry, 10, 20);
    const actual = paginator.paginate(input, 100, 40, undefined, current.metrics,
      { key, snapshot: current.snapshot, restore: current.restore });
    assert.deepEqual(actual, paginatePublicationBlocks(input, 100, 40, undefined, cold.metrics));
    assert.deepEqual(current.snapshot(), cold.snapshot());
    return actual;
  };
  const first = run(blocks);
  const kept = blocks.map((block, i) => i < 10 ? { ...block, keepSectionTogether: true } : block);
  const changed = run(kept);
  assert.equal(changed.sectionWarnings![0]!.reason, 'oversized');
  assert.strictEqual(changed.placements[159], first.placements[159]);
  const chain = structuredClone(kept);
  chain[39]!.keepWithNext = true;
  chain[40]!.forcePageBreakBefore = false;
  const grouped = run(chain);
  assert.notStrictEqual(grouped.placements[40], changed.placements[40]);
  const plate = structuredClone(chain);
  plate[125]!.insertedPagesAfter = [{ id: 'ad', styleId: 'alternate' }];
  assert.equal(run(plate).insertedPages![0]!.styleId, 'alternate');
});
