import assert from 'node:assert/strict';
import test from 'node:test';
import { matchesExternalWorkspaceScope, isWorkflowTaskVisible, normalizeWorkflowRole, resolveWorkflowRole, workflowContextFromHandoff, workflowRoles } from '../src/model/workflowRole.ts';
import { getWorkflowRoleCopy } from '../src/i18n/workflowRoleTranslations.ts';
import { workflowRolePreferences } from '../server/src/services/workflowRolePreference.ts';

test('old profiles and unrecognized preferences retain the complete workspace', () => {
  for (const value of [undefined, null, '', 'admin', 'OWNER', { role: 'editor' }]) {
    assert.equal(normalizeWorkflowRole(value), 'general');
    assert.equal(isWorkflowTaskVisible(normalizeWorkflowRole(value), 'publication-editor'), true);
  }
});

test('role menus prioritize writing, translation, review and production tasks', () => {
  assert.equal(isWorkflowTaskVisible('author', 'manuscript'), true);
  assert.equal(isWorkflowTaskVisible('author', 'editorial-workflow'), true);
  assert.equal(isWorkflowTaskVisible('author', 'assignments'), true);
  assert.equal(isWorkflowTaskVisible('author', 'publication-editor'), false);
  assert.equal(isWorkflowTaskVisible('translator', 'translations'), true);
  assert.equal(isWorkflowTaskVisible('reviewer', 'editorial-workflow'), true);
  assert.equal(isWorkflowTaskVisible('editor', 'assignments'), true);
  assert.equal(isWorkflowTaskVisible('copyeditor', 'validation'), true);
  assert.equal(isWorkflowTaskVisible('layout-editor', 'publication-editor'), true);
  assert.equal(isWorkflowTaskVisible('layout-editor', 'translations'), false);
});

test('every role retains document opening, settings, tools and the full-menu escape hatch', () => {
  for (const role of workflowRoles) {
    for (const task of ['document', 'settings', 'tools'] as const) assert.equal(isWorkflowTaskVisible(role, task), true);
    assert.equal(isWorkflowTaskVisible(role, 'publication-editor', true), true);
    assert.equal(isWorkflowTaskVisible(role, 'assignments', true), true);
  }
});

test('verified OJS/OMP roles override the preference only for the matching manuscript', () => {
  for (const source of ['ojs', 'omp'] as const) {
    for (const role of ['author', 'editor'] as const) {
      const context = workflowContextFromHandoff('article', source, role);
      assert.deepEqual(resolveWorkflowRole('translator', context, 'article'), { role, source });
      assert.deepEqual(resolveWorkflowRole('translator', context, 'other-article'), { role: 'translator', source: 'profile' });
      assert.equal(context?.manuscriptId, 'article');
    }
  }
});

test('review launches map to reviewer and unknown actor modes never imply editor', () => {
  assert.equal(workflowContextFromHandoff('article', 'ojs', 'review')?.role, 'reviewer');
  for (const mode of [undefined, null, 'admin', 'manager', 'OWNER', '']) {
    assert.equal(workflowContextFromHandoff('article', 'omp', mode), null);
  }
  assert.deepEqual(resolveWorkflowRole('author', null, 'article'), { role: 'author', source: 'profile' });
});

test('client preferences match the API role vocabulary without institutional privilege roles', () => {
  assert.deepEqual(workflowRoles, workflowRolePreferences);
  assert.equal((workflowRoles as readonly string[]).includes('ADMIN'), false);
});

test('primary languages label every role and explain document-scoped external roles', () => {
  for (const locale of ['en', 'hu', 'de']) {
    const copy = getWorkflowRoleCopy(locale);
    for (const role of workflowRoles) assert.ok(copy.roles[role]);
    assert.ok(copy.showAll && copy.sources.ojs && copy.sources.omp && copy.hint);
  }
});


test('specialist presets focus real menu tasks without granting permissions', () => {
  for (const [role, visible, hidden] of [
    ['researcher', ['modules', 'agents', 'references'], ['publication', 'assignments']],
    ['bibliographer', ['references', 'lists', 'modules'], ['agents', 'publication-editor']],
    ['metadata-editor', ['contributors', 'validation', 'integrations'], ['modules', 'publication-editor']],
    ['publisher', ['editorial-workflow', 'publication-editor', 'signatures'], ['modules', 'translations']],
    ['prepress', ['publication', 'publication-editor', 'validation'], ['agents', 'editorial-workflow']],
  ] as const) {
    assert.equal(normalizeWorkflowRole(role), role);
    for (const task of visible) assert.equal(isWorkflowTaskVisible(role, task), true, role + ':' + task);
    for (const task of hidden) {
      assert.equal(isWorkflowTaskVisible(role, task), false, role + ':' + task);
      assert.equal(isWorkflowTaskVisible(role, task, true), true);
    }
    assert.equal(workflowContextFromHandoff('article', 'ojs', role), null);
    assert.equal(resolveWorkflowRole(role, workflowContextFromHandoff('article', 'omp', 'author'), 'article').role, 'author');
  }
});


test('external workspace context never follows an unrelated document or account', () => {
  const scope = { userId: 'alice', manuscriptId: 'article' };
  assert.equal(matchesExternalWorkspaceScope(scope, 'alice', 'article', true), true);
  assert.equal(matchesExternalWorkspaceScope(scope, 'alice', 'other', true), false);
  assert.equal(matchesExternalWorkspaceScope(scope, 'bob', 'article', true), false);
  assert.equal(matchesExternalWorkspaceScope(scope, 'alice', 'article', false), false);
  assert.equal(matchesExternalWorkspaceScope(scope, undefined, 'article', true), false);
  assert.equal(matchesExternalWorkspaceScope(null, 'alice', 'article', true), false);
});
