import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { publicationCommandDefinitions } from '../src/components/publicationCommands';
import {
  PUBLICATION_ARRANGEMENT_KEY, PUBLICATION_WORKSPACE_STORAGE_KEY,
  readPublicationWorkspacePreferences, savePublicationWorkspacePreferences,
} from '../src/components/publicationWorkspaceLayout';
import { getModulePreferencesStorageKey, writeStudioModulePreferences } from '../src/modules/preferences';
import {
  workspaceIds, workspaceRegistry, workspaceMenuCategories, legacyMenuCategories,
  legacyActionInventory, listWorkspaceCommands, findWorkspaceCommand,
} from '../src/workspace/registry';
import {
  defaultWorkspacePreferences, readWorkspacePreferences, saveWorkspacePreferences,
  workspacePreferencesKey, normalizeWorkspacePreferences,
} from '../src/workspace/preferences';

function memoryStorage() {
  const data = new Map<string, string>();
  return { data, getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); } };
}
const source = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('UWS-01 workspace definitions separate presentation from document type', () => {
  assert.deepEqual(workspaceIds, ['manuscript', 'proofreading', 'publication']);
  assert.equal(workspaceRegistry.manuscript.surface, 'continuous');
  assert.equal(workspaceRegistry.proofreading.surface, 'continuous');
  assert.equal(workspaceRegistry.publication.surface, 'paginated');
  for (const id of workspaceIds) {
    const panels = workspaceRegistry[id].dockPanels;
    assert.equal(new Set(panels).size, panels.length);
    assert.ok(workspaceRegistry[id].labelKey.startsWith('workspace.'));
  }
});

test('all DTP commands retain their original identities and do not collide with file operations', () => {
  const entries = listWorkspaceCommands();
  assert.equal(new Set(entries.map(entry => entry.id)).size, entries.length);
  for (const command of Object.keys(publicationCommandDefinitions)) {
    const entry = entries.find(item => item.id === 'publication:' + command);
    assert.ok(entry && entry.source === 'publication');
    assert.equal(entry.command, command);
  }
  assert.equal(entries.filter(entry => entry.source === 'publication').length, Object.keys(publicationCommandDefinitions).length);
  assert.notDeepEqual(findWorkspaceCommand('publication:save'), findWorkspaceCommand('action:file.save'));
  assert.ok(entries.every(entry => workspaceMenuCategories.includes(entry.category)));
  assert.ok(entries.every(entry => !('execute' in entry)));
});

test('StudioMenu navigation and supplementary routes are inventoried', () => {
  const studioMenu = source('src/components/StudioMenu.tsx');
  const routes = [...studioMenu.matchAll(/setActiveView\('([^']+)'\)/g)].map(match => match[1]);
  assert.ok(routes.length >= 16);
  assert.ok(routes.every(route => Object.hasOwn(legacyMenuCategories, route)));
  const supplement = source('src/components/StudioMenuWithHelp.tsx');
  for (const route of ['lists', 'agents', 'integrations', 'modules', 'help', 'feedback']) {
    assert.ok(supplement.includes('data-' + route + '-navigation'));
    assert.ok(Object.hasOwn(legacyMenuCategories, route));
  }
  assert.ok(supplement.includes('data-google-play-feedback'));
  assert.ok(Object.hasOwn(legacyMenuCategories, 'google-play-feedback'));
  assert.ok(Object.hasOwn(legacyActionInventory, 'integrations.ompRevision'));
});

test('legacy migration is read-only, scoped, and retains existing DTP preset', () => {
  const storage = memoryStorage();
  storage.setItem(PUBLICATION_WORKSPACE_STORAGE_KEY, JSON.stringify({ version: 1, dockWidth: 412 }));
  savePublicationWorkspacePreferences({ preset: 'custom',
    custom: { groupOrder: ['pages', 'text', 'layout', 'delivery'], toolOrder: readPublicationWorkspacePreferences(storage).custom.toolOrder, dockSide: 'left' } }, storage);
  writeStudioModulePreferences('alice', { workspaceId: 'default', activeModuleIds: ['genealogy', 'genealogy', 'history-archives'] }, storage);
  writeStudioModulePreferences('bob', { workspaceId: 'default', activeModuleIds: ['musicology'] }, storage);
  const before = [...storage.data];
  const alice = readWorkspacePreferences('alice', storage);
  assert.equal(alice.activeWorkspace, 'manuscript');
  assert.equal(alice.modes.publication.dockWidth, 412);
  assert.equal(alice.modes.publication.dockSide, 'left');
  assert.deepEqual(alice.modes.manuscript.researchModuleOrder, ['genealogy', 'history-archives']);
  assert.deepEqual(readWorkspacePreferences('bob', storage).modes.manuscript.researchModuleOrder, ['musicology']);
  assert.deepEqual([...storage.data], before);
  alice.activeWorkspace = 'proofreading';
  alice.modes.proofreading.dockWidth = 500;
  assert.equal(saveWorkspacePreferences('alice', alice, storage), true);
  assert.equal(readWorkspacePreferences('alice', storage).activeWorkspace, 'proofreading');
  assert.equal(readWorkspacePreferences('alice', storage).modes.proofreading.dockWidth, 500);
  assert.equal(readWorkspacePreferences('alice', storage).modes.publication.dockWidth, 412);
  assert.equal(readWorkspacePreferences('bob', storage).activeWorkspace, 'manuscript');
  for (const key of [PUBLICATION_ARRANGEMENT_KEY, PUBLICATION_WORKSPACE_STORAGE_KEY, getModulePreferencesStorageKey('alice', 'default')]) {
    assert.equal(storage.getItem(key), new Map(before).get(key));
  }
  assert.equal(readPublicationWorkspacePreferences(storage).preset, 'custom');
});

test('preferences reject invalid modes, geometry, panels and module hints; preserve explicit empty state', () => {
  const value = normalizeWorkspacePreferences({ version: 1, activeWorkspace: 'unknown', modes: {
    manuscript: { dockWidth: 9000, dockSide: 'up', panelOrder: ['notes', 'notes', 'bogus'],
      visiblePanels: [], activePanel: 'bogus', researchModuleOrder: ['genealogy', 'genealogy', 5, '<bad>'] },
    proofreading: { dockWidth: -30, researchModuleOrder: ['genealogy'], visiblePanels: ['history', 'history', 'research-modules'], activePanel: 'proofing' },
  } });
  assert.equal(value.activeWorkspace, 'manuscript');
  assert.equal(value.modes.manuscript.dockWidth, 680);
  assert.equal(value.modes.manuscript.dockSide, 'right');
  assert.equal(value.modes.manuscript.panelOrder[0], 'notes');
  assert.deepEqual(value.modes.manuscript.visiblePanels, []);
  assert.equal(value.modes.manuscript.activePanel, null);
  assert.deepEqual(value.modes.manuscript.researchModuleOrder, ['genealogy']);
  assert.equal(value.modes.proofreading.dockWidth, 194);
  assert.deepEqual(value.modes.proofreading.researchModuleOrder, []);
  assert.deepEqual(value.modes.proofreading.visiblePanels, ['history']);
  assert.equal(value.modes.proofreading.activePanel, 'history');
});

test('missing, corrupt, restricted and newer-version storage are safe', () => {
  const storage = memoryStorage();
  const key = workspacePreferencesKey('a/b');
  assert.notEqual(key, workspacePreferencesKey('a%2Fb'));
  storage.setItem(key, '{');
  assert.deepEqual(readWorkspacePreferences('a/b', storage), defaultWorkspacePreferences());
  const future = JSON.stringify({ version: 2, data: 'retain' });
  storage.setItem(key, future);
  assert.deepEqual(readWorkspacePreferences('a/b', storage), defaultWorkspacePreferences());
  assert.equal(saveWorkspacePreferences('a/b', defaultWorkspacePreferences(), storage), false);
  assert.equal(storage.getItem(key), future);
  const denied = { getItem: () => { throw Error('denied'); }, setItem: () => { throw Error('denied'); } };
  assert.deepEqual(readWorkspacePreferences('a/b', denied), defaultWorkspacePreferences());
  assert.equal(saveWorkspacePreferences('a/b', defaultWorkspacePreferences(), denied), false);
  assert.deepEqual(readWorkspacePreferences('a/b', null), defaultWorkspacePreferences());
  assert.equal(saveWorkspacePreferences('a/b', defaultWorkspacePreferences(), null), false);
});

test('workspace preferences are presentation only, never persisted into the canonical document store', () => {
  assert.doesNotMatch(source('src/app/useStudioStore.ts'), /workspace\/(?:registry|preferences|publicationPreferenceStorage)/);
  assert.doesNotMatch(source('src/workspace/preferences.ts'), /useStudioStore|loadManuscript|checkpoint\(/);
  assert.doesNotMatch(source('src/components/AppLayout.tsx'), /loadManuscript\(|checkpoint\(/);
  assert.match(source('src/components/StudioMenu.tsx'), /legacyMenuCategories/);
});
