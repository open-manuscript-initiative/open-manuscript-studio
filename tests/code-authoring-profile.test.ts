import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import validateCodeAuthoring from '../src/schemas/generated/codeAuthoring.js';
import { invalidCodeAuthoringFields } from '../src/model/codeAuthoringProfile.ts';
import { createDocumentStructureProfile } from '../src/model/documentProfile.ts';
import type { OmiManuscriptState } from '../src/types/omi.ts';
import { github, type Listing } from '../src/integrations/github/client.ts';

test('canonical code-authoring fixture and malformed persisted working metadata', () => {
  const subject = JSON.parse(readFileSync(new URL('../src/schemas/fixtures/studio-code-authoring-1.json', import.meta.url), 'utf8')) as { kind: string; value: Record<string, unknown> };
  assert.ok(validateCodeAuthoring(subject));
  const state = { documentStructure: createDocumentStructureProfile('project'), sections: [{
    id: 'study', blocks: [
      { id: 'code', type: 'paragraph', content: JSON.stringify({ type: 'doc', content: [{ type: 'codeBlock', attrs: { omiSourceName: 'src/main.py', omiHideFromPublication: true } }] }) },
      { id: 'result', type: 'chart', content: '', visual: { ...subject.value, cells: [['x', 'y'], ['1', '2']] } },
    ],
  }] } as unknown as OmiManuscriptState;
  assert.deepEqual(invalidCodeAuthoringFields(state), []);
  const malformed = structuredClone(state);
  const block = malformed.sections[0].blocks[1];
  if (block.visual?.kind !== 'chart') throw Error('fixture');
  block.visual.sourceCodeDigest = 'invalid';
  assert.ok(invalidCodeAuthoringFields(malformed).includes('sourceCodeDigest'));
  // Missing/stale source references are intentionally repairable metadata.
  assert.deepEqual(invalidCodeAuthoringFields({ ...state, sections: [{ ...state.sections[0], blocks: [state.sections[0].blocks[1]] }] }), []);
});

test('GitHub transport denies a complete OMI upload to a public repository before any request', async () => {
  const listing: Listing = { repo: { id: 8, name: 'team/project', branch: 'main', branches: ['main'], private: false },
    branch: 'main', folder: '', head: 'a'.repeat(40), refId: 'ref', files: [], folders: [], blocked: [], newFolder: false };
  const old = globalThis.fetch;
  let requests = 0;
  try {
    globalThis.fetch = async () => { requests++; throw Error('unexpected network'); };
    const api = github('example_access_token', new AbortController().signal);
    await assert.rejects(api.commit(listing, [{ name: 'backup.OMI', bytes: new Uint8Array([1]) }], 'Backup', () => {}), { code: 'denied' });
    assert.equal(requests, 0);
  } finally { globalThis.fetch = old; }
});

test('LaTeX known metadata is portable and stale or future maps remain repairable', async () => {
  const { readLatexMap } = await import('../src/model/latexAuthoringProfile.ts');
  const fixture = JSON.parse(readFileSync(new URL('../src/schemas/fixtures/studio-latex-authoring-1.json', import.meta.url), 'utf8'));
  const attrs = { language: 'latex', omiHideFromPublication: true, omiLatexMap: JSON.stringify(fixture.value) };
  const state = (fields: object) => ({ sections: [{ id: 'study', blocks: [{
    id: 'code', type: 'paragraph', content: JSON.stringify({ type: 'doc', content: [{ type: 'codeBlock', attrs: fields }] }),
  }] }] }) as unknown as OmiManuscriptState;
  assert.deepEqual(invalidCodeAuthoringFields(state(attrs)), []); // deliberately missing source ID
  assert.deepEqual(invalidCodeAuthoringFields(state({...attrs, omiLatexMap: '{broken'})), ['omiLatexMap']);
  assert.deepEqual(invalidCodeAuthoringFields(state({...attrs, omiLatexAssets: JSON.stringify({original:[{name:'bad',data:42,digest:'x'}]})})), ['omiLatexAssets']);
  const future = JSON.stringify({version:3, extension:{opaque:true}});
  assert.deepEqual(invalidCodeAuthoringFields(state({...attrs, omiLatexMap:future})), []);
  assert.deepEqual(readLatexMap(future), JSON.parse(future));
});

test('private LaTeX recovery wrappers cannot enter generic GitHub source transfer, even under a different name', async () => {
  const { sourceFile } = await import('../src/integrations/github/client.ts');
  assert.equal(sourceFile('backup.OMI.TEX'), false);
  assert.equal(sourceFile('paper.tex'), true);
  const listing: Listing = { repo: { id: 8, name: 'team/project', branch: 'main', branches: ['main'], private: false },
    branch: 'main', folder: '', head: 'a'.repeat(40), refId: 'ref', files: [], folders: [], blocked: [], newFolder: false };
  const old = globalThis.fetch;
  let requests = 0;
  try {
    globalThis.fetch = async () => { requests++; throw Error('unexpected network'); };
    for (const privateRepo of [false, true]) {
      const target = {...listing,repo:{...listing.repo,private:privateRepo}};
      for (const [name,text] of [['renamed.tex','% OMI-ARCHIVE/1 fake'],['manual.txt','text\n% OMI-PACKAGE\n%AAA'],['backup.omi.tex','damaged']]) {
        await assert.rejects(github('example_access_token',new AbortController().signal).commit(target,[{name,bytes:new TextEncoder().encode(text)}],'Backup',()=>{}),{code:'denied'});
      }
    }
    const api = github('example_access_token',new AbortController().signal);
    const archive = '% OMI-ARCHIVE/1 fake';
    await assert.rejects(api.mergeBranches({listing:{...listing,branch:'draft'},incoming:'review',head:'b'.repeat(40),refId:'incoming',ancestor:'c'.repeat(40),tree:'d'.repeat(40),files:[{path:'renamed.tex',ours:'ordinary source',ancestor:'ordinary source',theirs:archive,parts:[archive],theirsSha:'e'.repeat(40)}]},new Map(),'Merge',()=>{}),{code:'denied'});
    assert.equal(requests,0);
  } finally { globalThis.fetch = old; }
});

test('LaTeX profile 2 validates rich notes, grouped references and literal numbers without resolving stale bindings', () => {
  const state = {
    sections: [{id:'s',blocks:[{id:'b',type:'paragraph',content:JSON.stringify({type:'doc',content:[
      {type:'omiCrossReference',attrs:{omiLatexCommand:'Cref',omiLatexMembers:[{crossReferenceId:'stale',anchorId:'missing'}]}},
      {type:'omiCitation',attrs:{omiLatexCommand:'textcite'}},
    ]})}]}],
    annotations:[{noteExplicitNumber:0,bodyContent:JSON.stringify({type:'doc',content:[
      {type:'omiNestedFootnote',attrs:{number:0},content:[
        {type:'text',text:'key',marks:[{type:'omiLatexCitation',attrs:{index:0,omiLatexTargets:[null,{key:'key',id:'missing'}]}}]},
        {type:'text',text:'x',marks:[{type:'omiNoteDisplayMath',attrs:{index:1}}]},
      ]},
    ]})}],
  } as unknown as OmiManuscriptState;
  assert.deepEqual(invalidCodeAuthoringFields(state), []);
  const broken = structuredClone(state);
  broken.sections[0].blocks[0].content = broken.sections[0].blocks[0].content.replace('"Cref"','"invalid"');
  broken.annotations[0].noteCustomMark = '*';
  broken.annotations[0].bodyContent = broken.annotations[0].bodyContent!.replace('"number":0','"number":-1').replace('"index":1','"index":256');
  assert.deepEqual(new Set(invalidCodeAuthoringFields(broken)), new Set(['omiLatexCommand','noteExplicitNumber','omiNestedFootnote','omiNoteDisplayMath']));
});
