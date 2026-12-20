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
