import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { canOpenLocalPublicationWorkspace } from '../src/workspace/publicationWorkspaceGate';

test('local publication gate accepts explicit non-membership but not a collaborative owner or unknown failure', async () => {
  const disabled = { enabled: async () => false, access: async () => { throw Error('must not fetch'); } };
  assert.equal(await canOpenLocalPublicationWorkspace('doc', disabled), true);
  assert.equal(await canOpenLocalPublicationWorkspace('doc', { enabled: async () => true, access: async () => ({ members: [] }) }), true);
  assert.equal(await canOpenLocalPublicationWorkspace('doc', { enabled: async () => true, access: async () => ({ members: [{ role: 'OWNER' }] }) }), false);
  assert.equal(await canOpenLocalPublicationWorkspace('doc', { enabled: async () => true, access: async () => { throw Object.assign(Error('no active membership'), { status: 403, code: 'FORBIDDEN' }); } }), true);
  for (const error of [Error('offline'), Object.assign(Error('denied'), { status: 403 }), Object.assign(Error('failure'), { status: 500, code: 'FORBIDDEN' })]) {
    assert.equal(await canOpenLocalPublicationWorkspace('doc', { enabled: async () => true, access: async () => { throw error; } }), false);
  }
  assert.equal(await canOpenLocalPublicationWorkspace('doc', { enabled: async () => { throw Error('offline'); }, access: disabled.access }), false);
});

test('integrated DTP reuses its existing entry and suspends the same authoring subtree', () => {
  const source = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  const shell = source('src/components/ManuscriptWorkspaceShell.tsx');
  assert.match(shell, /hidden=\{publicationActive\} inert=\{publicationActive \|\| undefined\}/);
  assert.match(shell, /\{children\}/);
  assert.match(shell, /publicationActive && !menuOpen \? <IntegratedPublicationWorkspace/);
  const integrated = source('src/components/IntegratedPublicationWorkspace.tsx');
  assert.match(integrated, /import \{ PublicationWorkspaceEntry \} from '\.\/PublicationWorkspaceEntry'/);
  assert.match(integrated, /<PublicationWorkspaceEntry key=\{userId\}/);
  assert.doesNotMatch(integrated, /<Suspense|lazy\(/);
  assert.match(integrated, /useLayoutEffect\(\(\) => registerPublicationEditor\(\), \[\]\)/);
  assert.doesNotMatch(integrated, /loadManuscript|checkpoint\(|new Editor\(/);
  const layout = source('src/components/AppLayout.tsx');
  assert.match(layout, /!collaborativeOwnerActive && isWorkflowTaskVisible\(role.role, 'publication-editor'\)/);
  assert.match(layout, /publicationKey === scopeKey && !menuOpen/);
  assert.match(layout, /closePublication\(\); onOpenMenu\(\);/);
  assert.match(source('src/workspace/usePublicationWorkspaceGate.ts'), /result\?\.key === scopeKey && result\.revision === revision/);
});
