import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildNoteNumberMap,
  collectNoteAnchors,
  createNoteAnnotation,
  getNoteNumber,
  reconcileNoteState,
  removeNoteFromState,
} from '../src/model/notes.ts';
import type { OmiManuscriptState } from '../src/types/omi.ts';

function noteDocument(...noteIds: string[]): string {
  return JSON.stringify({
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: noteIds.map((noteId) => ({
          type: 'omiNote',
          attrs: {
            noteId,
            anchorId: `anchor-${noteId}`,
            label: '?',
            noteType: 'footnote',
          },
        })),
      },
    ],
  });
}

function createState(): OmiManuscriptState {
  const now = '2026-08-07T00:00:00.000Z';

  return {
    schema: 'https://openmanuscript.org/schemas/omi-manuscript-0.3.schema.json',
    id: 'manuscript-1',
    version: '0.1.0-alpha.1',
    identityModelVersion: 'OMI-SPEC-150@0.1.0',
    locale: 'en',
    title: 'Test',
    keywords: [],
    agents: [],
    contributions: [],
    tombstones: [],
    sections: [
      {
        id: 'section-1',
        title: 'Section',
        blocks: [
          {
            id: 'block-1',
            type: 'paragraph',
            content: noteDocument('note-a', 'note-b'),
          },
        ],
      },
    ],
    annotations: [
      createNoteAnnotation({
        id: 'note-a',
        anchorId: 'anchor-note-a',
        targetBlockId: 'block-1',
        body: 'First note',
        timestamp: now,
      }),
      createNoteAnnotation({
        id: 'note-b',
        anchorId: 'anchor-note-b',
        targetBlockId: 'block-1',
        kind: 'endnote',
        body: 'Second note',
        timestamp: now,
      }),
    ],
    citations: [],
    createdAt: now,
    updatedAt: now,
  };
}

test('note annotations remain separate from inline anchors', () => {
  const state = createState();
  const anchors = collectNoteAnchors(state);

  assert.equal(anchors.length, 2);
  assert.equal(state.annotations[0]?.body, 'First note');
  assert.equal(getNoteNumber(state, 'note-a'), 1);
  assert.equal(getNoteNumber(state, 'note-b'), 2);
});

test('reconciliation numbers anchors and derives note presentation from annotation metadata', () => {
  const result = reconcileNoteState(createState());
  const block = result.state.sections[0]?.blocks[0];
  const parsed = JSON.parse(block?.content ?? '{}') as {
    content?: Array<{ content?: Array<{ attrs?: Record<string, unknown> }> }>;
  };
  const inline = parsed.content?.[0]?.content ?? [];

  assert.equal(inline[0]?.attrs?.label, '1');
  assert.equal(inline[1]?.attrs?.label, '2');
  assert.equal(inline[1]?.attrs?.noteType, 'endnote');
  assert.ok(result.blockChanges.length >= 1);
});

test('inline notes are unnumbered while an export style can include them in the numbered sequence', () => {
  const state = createState();
  state.sections[0]!.blocks[0]!.content = noteDocument('note-a', 'note-local', 'note-b');
  state.annotations.push(createNoteAnnotation({
    id: 'note-local',
    anchorId: 'anchor-note-local',
    targetBlockId: 'block-1',
    kind: 'author-note',
    body: 'Editorial aside',
  }));

  assert.equal(getNoteNumber(state, 'note-a'), 1);
  assert.equal(getNoteNumber(state, 'note-local'), undefined);
  assert.equal(getNoteNumber(state, 'note-b'), 2);
  const allNumbered = buildNoteNumberMap(state, undefined, { includeLocalNotes: true });
  assert.equal(allNumbered.get('note-a'), 1);
  assert.equal(allNumbered.get('note-local'), 2);
  assert.equal(allNumbered.get('note-b'), 3);

  const reconciled = reconcileNoteState(state);
  const content = JSON.parse(reconciled.state.sections[0]!.blocks[0]!.content) as {
    content: Array<{ content: Array<{ attrs: { label: string; noteType: string } }> }>;
  };
  const markers = content.content[0]!.content;
  assert.deepEqual(markers.map((node) => node.attrs.label), ['1', '', '2']);
  assert.equal(markers[1]!.attrs.noteType, 'author-note');
  assert.equal(reconciled.state.annotations.find((note) => note.id === 'note-local')?.body, 'Editorial aside');
});

test('deleting a note removes its inline anchor and renumbers surviving notes', () => {
  const result = removeNoteFromState(createState(), 'note-a');
  const anchors = collectNoteAnchors(result.state);

  assert.deepEqual(
    result.state.annotations.map((annotation) => annotation.id),
    ['note-b'],
  );
  assert.deepEqual(anchors.map((anchor) => anchor.noteId), ['note-b']);
  assert.equal(getNoteNumber(result.state, 'note-b'), 1);
  assert.equal(result.removedAnnotations[0]?.id, 'note-a');
});

test('orphan note annotations are removed only when explicitly requested', () => {
  const state = createState();
  state.sections[0]!.blocks[0]!.content = noteDocument('note-a');

  const preserved = reconcileNoteState(state, {
    removeOrphanAnnotations: false,
  });
  const cleaned = reconcileNoteState(state, {
    removeOrphanAnnotations: true,
  });

  assert.equal(preserved.state.annotations.length, 2);
  assert.deepEqual(
    cleaned.state.annotations.map((annotation) => annotation.id),
    ['note-a'],
  );
  assert.equal(cleaned.removedAnnotations[0]?.id, 'note-b');
});


test('nested sections and child blocks contribute note anchors in document order', () => {
  const state = createState();
  const childSection = {
    id: 'nested-section', title: 'Nested', blocks: [{
      id: 'nested-parent', type: 'paragraph' as const, content: noteDocument('note-c'),
      children: [{ id: 'nested-child', type: 'paragraph' as const, content: noteDocument('note-d') }],
    }],
  };
  state.sections[0]!.children = [childSection];
  state.annotations.push(
    createNoteAnnotation({ id: 'note-c', anchorId: 'anchor-note-c', targetBlockId: 'nested-parent' }),
    createNoteAnnotation({ id: 'note-d', anchorId: 'anchor-note-d', targetBlockId: 'nested-child' }),
  );
  const original = structuredClone(state);
  assert.deepEqual(collectNoteAnchors(state).map((anchor) => [
    anchor.noteId, anchor.sectionId, anchor.blockId,
  ]), [
    ['note-a', 'section-1', 'block-1'],
    ['note-b', 'section-1', 'block-1'],
    ['note-c', 'nested-section', 'nested-parent'],
    ['note-d', 'nested-section', 'nested-child'],
  ]);
  assert.equal(getNoteNumber(state, 'note-c'), 3);
  assert.equal(getNoteNumber(state, 'note-d'), 4);

  const reconciled = reconcileNoteState(state);
  assert.equal(reconciled.state.annotations.find((note) => note.id === 'note-d')?.targetBlockId, 'nested-child');
  assert.equal(reconciled.blockChanges.some((change) => change.blockId === 'nested-child'), true);
  assert.ok(reconciled.state.sections[0]!.children![0]!.blocks[0]!.children![0]!.content.includes('"label":"4"'));
  assert.deepEqual(state, original, 'reading and reconciliation must not mutate author state');
});

test('removing a nested note keeps sibling text and unrelated note anchors intact', () => {
  const state = createState();
  const nested = {
    id: 'nested-section', title: 'Nested', blocks: [{
      id: 'nested-parent', type: 'paragraph' as const, content: noteDocument('note-c'),
      children: [{ id: 'nested-child', type: 'paragraph' as const, content: noteDocument('note-d') }],
    }],
  };
  state.sections[0]!.children = [nested];
  state.annotations.push(
    createNoteAnnotation({ id: 'note-c', anchorId: 'anchor-note-c', targetBlockId: 'nested-parent' }),
    createNoteAnnotation({ id: 'note-d', anchorId: 'anchor-note-d', targetBlockId: 'nested-child' }),
  );
  const original = structuredClone(state);
  const result = removeNoteFromState(state, 'note-c');
  assert.deepEqual(collectNoteAnchors(result.state).map((anchor) => anchor.noteId), [
    'note-a', 'note-b', 'note-d',
  ]);
  assert.deepEqual(result.blockChanges.map((item) => item.blockId).sort(), [
    'block-1', 'nested-child', 'nested-parent',
  ]);
  assert.equal(result.removedAnnotations[0]?.id, 'note-c');
  assert.equal(result.state.annotations.find((item) => item.id === 'note-d')?.targetBlockId, 'nested-child');
  assert.deepEqual(state, original, 'deleting a note must not mutate the original state');
});

test('note numbering includes nested table anchors in document order and model removal preserves cell text',async()=>{
  const {createTableBlock}=await import('../src/model/visualBlocks.ts');
  const {tableCellDocument,cellNestedTable}=await import('../src/model/tableLayout.ts');
  const state=createState();
  const nested={kind:'table',cells:[['']],headerRows:0,cellContent:{'0:0':noteDocument('note-cell')}};
  const cell=JSON.stringify({type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'Before'}]},{type:'omiCellTable',attrs:{table:nested}},{type:'paragraph',content:[{type:'text',text:'After'}]}]});
  state.sections[0]!.blocks.splice(0,1,{id:'block-1',type:'paragraph',content:noteDocument('note-a')},createTableBlock([['Before\n\nAfter']],{headerRows:0,cellContent:{'0:0':cell}},'cell-table'),{id:'block-2',type:'paragraph',content:noteDocument('note-b')});
  state.annotations.push(createNoteAnnotation({id:'note-cell',anchorId:'anchor-note-cell',targetBlockId:'cell-table',body:'Cell note'}));
  const anchors=collectNoteAnchors(state);
  assert.deepEqual(anchors.map(a=>a.noteId),['note-a','note-cell','note-b']);
  assert.equal(anchors[1]?.blockId,'cell-table');
  assert.equal(buildNoteNumberMap(state).get('note-cell'),2);
  const reconciled=reconcileNoteState(state,{removeOrphanAnnotations:true}).state;
  assert.equal(reconciled.annotations.length,3);
  const table=reconciled.sections[0]!.blocks[1]!.visual;
  assert.ok(table?.kind==='table');
  const node=tableCellDocument(table,0,0)?.content?.[1];
  assert.ok(node);
  const inner=cellNestedTable(node);
  assert.ok(inner);
  assert.equal(tableCellDocument(inner,0,0)?.content?.[0]?.content?.[0]?.attrs?.label,'2');
  const removed=removeNoteFromState(reconciled,'note-cell').state;
  assert.deepEqual(collectNoteAnchors(removed).map(a=>a.noteId),['note-a','note-b']);
  assert.equal(buildNoteNumberMap(removed).get('note-b'),2);
  const remaining=removed.sections[0]!.blocks[1]!.visual;
  assert.ok(remaining?.kind==='table');
  assert.equal(remaining.cells[0]?.[0],'Before\n\nAfter');
});

test('cell note insertion is atomic, rejects unauthorized anchors, and shares document numbering',async()=>{
  const {createTableBlock}=await import('../src/model/visualBlocks.ts');
  const {applyTableNoteEdit}=await import('../src/model/notes.ts');
  const {tableCellDocument}=await import('../src/model/tableLayout.ts');
  const state=createState();
  const block=createTableBlock([['Cell']],{headerRows:0},'note-table');
  state.sections[0]!.blocks.push(block);
  const original=block.visual;
  assert.ok(original?.kind==='table');
  const insertion={id:'new-note',anchorId:'new-anchor',kind:'endnote'} as const;
  const anchor={type:'omiNote',attrs:{noteId:insertion.id,anchorId:insertion.anchorId,label:'?',noteType:insertion.kind}};
  const raw=JSON.stringify({type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'Cell'},anchor]}]});
  const next={...original,cellContent:{'0:0':raw}};
  assert.equal(applyTableNoteEdit(state,block.id,original,next),undefined);
  assert.equal(applyTableNoteEdit(state,block.id,{...original,cells:[['Stale']]},next,insertion),undefined);
  assert.equal(applyTableNoteEdit(state,block.id,original,next,{...insertion,kind:'footnote'}),undefined);
  const changed=applyTableNoteEdit(state,block.id,original,next,insertion,'agent-test','2026-11-25T00:00:00.000Z');
  assert.ok(changed);
  assert.equal(state.annotations.length,2);
  assert.equal(changed.state.annotations.length,3);
  const note=changed.state.annotations.find(n=>n.id===insertion.id);
  assert.equal(note?.targetBlockId,block.id);
  assert.equal(note?.noteKind,'endnote');
  assert.equal(note?.creatorAgentId,'agent-test');
  assert.equal(buildNoteNumberMap(changed.state).get(insertion.id),3);
  const table=changed.state.sections[0]!.blocks.at(-1)?.visual;
  assert.ok(table?.kind==='table');
  assert.equal(tableCellDocument(table,0,0)?.content?.[0]?.content?.[1]?.attrs?.label,'3');
  assert.equal(applyTableNoteEdit(changed.state,block.id,table,original),undefined);
  assert.equal(applyTableNoteEdit(changed.state,block.id,table,next,insertion),undefined);
  const removed=removeNoteFromState(changed.state,insertion.id).state;
  assert.equal(removed.annotations.some(n=>n.id===insertion.id),false);
  assert.deepEqual(collectNoteAnchors(removed).map(n=>n.noteId),['note-a','note-b']);
  const final=removed.sections[0]!.blocks.at(-1)?.visual;
  assert.ok(final?.kind==='table');
  assert.deepEqual(final.cells,[['Cell']]);
});

test('cached note anchors follow changed content and section ownership without leaking mutable results', () => {
  const state = createState();
  const first = collectNoteAnchors(state);
  first[0]!.noteId = 'not-the-source';
  assert.equal(collectNoteAnchors(state)[0]!.noteId, 'note-a');
  const block = state.sections[0]!.blocks[0]!;
  block.content = noteDocument('note-b');
  assert.deepEqual(collectNoteAnchors(state).map(anchor => anchor.noteId), ['note-b']);
  const moved = { ...state, sections: [{ ...state.sections[0]!, id: 'moved-section' }] };
  assert.equal(collectNoteAnchors(moved)[0]!.sectionId, 'moved-section');
  assert.equal(collectNoteAnchors(state)[0]!.sectionId, 'section-1');
});


test('legacy margin notes remain unnumbered and retain their role during reconciliation', () => {
  const state = createState();
  state.annotations[0] = { ...state.annotations[0]!, noteKind: undefined, renderingHint: 'margin' };
  assert.equal(getNoteNumber(state, 'note-a'), undefined);
  assert.equal(getNoteNumber(state, 'note-b'), 1);
  const reconciled = reconcileNoteState(state).state;
  assert.equal(reconciled.annotations[0]?.noteKind, 'author-note');
  assert.equal(reconciled.annotations[0]?.renderingHint, 'margin');
  assert.equal(reconciled.annotations[0]?.body, 'First note');
  assert.equal(getNoteNumber(reconciled, 'note-b'), 1);
  state.annotations[0] = { ...state.annotations[0]!, noteKind: 'footnote' };
  assert.equal(getNoteNumber(state, 'note-a'), 1);
});
