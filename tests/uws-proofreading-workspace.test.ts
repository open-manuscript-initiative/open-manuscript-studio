import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { proofreadingTabs, resolveProofreadingTab } from '../src/workspace/proofreadingWorkspace';
import { createBlankManuscript } from '../src/document/createBlankManuscript';
import { validateStudioManuscript } from '../src/services/manuscriptValidation';

test('proofreading dock has separate tool views and respects workflow visibility', () => {
  assert.deepEqual(proofreadingTabs({ history: true, validation: true }), ['overview', 'changes', 'comments', 'language', 'history', 'validation']);
  assert.deepEqual(proofreadingTabs({ history: false, validation: false }), ['overview', 'changes', 'comments', 'language']);
  assert.equal(resolveProofreadingTab('validation', { history: true, validation: false }), 'overview');
  assert.equal(resolveProofreadingTab('history', { history: true, validation: false }), 'history');
  assert.equal(resolveProofreadingTab('comments'), 'overview');
});

test('dock reuses existing actions and mounts expensive optional tools only on selection', () => {
  const source = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  const panel = source('src/components/ProofingPanel.tsx');
  assert.match(panel, /currentTab === 'language' \? <ProofreadingSettings/);
  assert.match(panel, /currentTab === 'history' && workspace\?\.history/);
  assert.match(panel, /currentTab === 'validation' && workspace\?\.validation/);
  assert.match(panel, /<LazyHistoryPanel embedded/);
  assert.match(panel, /<LazyValidationPanel key=\{manuscript.id\} compact/);
  assert.match(panel, /setTrackChanges/);
  assert.match(panel, /acceptProofingChange/);
  assert.match(panel, /addProofingComment/);
  assert.doesNotMatch(panel, /setLanguageCheckEnabled\(|loadManuscript\(|checkpoint\(/);
  const shell = source('src/components/ManuscriptWorkspaceShell.tsx');
  assert.match(shell, /proofreadingValidationAvailable && !menuOpen && !authoringSuspended/);
  assert.match(source('src/components/AppLayout.tsx'), /isWorkflowTaskVisible\(role.role, 'validation'\)/);
});

test('validation cancellation prevents a partial report from being presented as valid', async () => {
  const source = createBlankManuscript({ kind: 'study', locale: 'en', title: 'Cancellation fixture' });
  const preAborted = new AbortController();
  preAborted.abort();
  await assert.rejects(validateStudioManuscript(source, { signal: preAborted.signal }), { name: 'AbortError' });
  const controller = new AbortController();
  let yields = 0;
  await assert.rejects(validateStudioManuscript(source, {
    signal: controller.signal,
    yieldBetweenChecks: async () => { yields++; controller.abort(); },
  }), { name: 'AbortError' });
  assert.equal(yields, 1);
});


test('custom panel order and visibility intersect current role availability and retain overview', () => {
  const options = { history: false, validation: true,
    panelOrder: ['history', 'validation', 'comments', 'proofing'] as const,
    visiblePanels: ['history', 'validation', 'comments'] as const };
  assert.deepEqual(proofreadingTabs(options), ['overview', 'validation', 'comments']);
  assert.equal(resolveProofreadingTab('history', options), 'overview');
  assert.equal(resolveProofreadingTab('changes', options), 'overview');
  assert.deepEqual(proofreadingTabs({ ...options, visiblePanels: [] }), ['overview']);
});
