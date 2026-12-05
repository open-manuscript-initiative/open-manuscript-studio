import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultWorkspacePreferences, readWorkspacePreferences, saveWorkspacePreferences } from '../src/workspace/preferences';
import { publicationPreferenceStorage } from '../src/workspace/publicationPreferenceStorage';
import { PUBLICATION_WORKSPACE_STORAGE_KEY, PUBLICATION_ARRANGEMENT_KEY, readPublicationDockWidth, savePublicationDockWidth, readPublicationWorkspacePreferences, savePublicationWorkspacePreferences } from '../src/components/publicationWorkspaceLayout';

function memoryStorage() {
  const data = new Map<string, string>();
  return { data, getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } };
}

test('authoring geometry and selected tools persist by user and mode, reset independently', () => {
  const storage = memoryStorage();
  const prefs = readWorkspacePreferences('alice', storage);
  prefs.modes.manuscript.dockWidth = 421;
  prefs.modes.manuscript.dockSide = 'left';
  prefs.modes.manuscript.selectedResearchModuleId = 'org.omi.mathematics';
  prefs.modes.proofreading.proofreadingTool = 'comments';
  assert.ok(saveWorkspacePreferences('alice', prefs, storage));
  const loaded = readWorkspacePreferences('alice', storage);
  assert.equal(loaded.modes.manuscript.dockWidth, 421);
  assert.equal(loaded.modes.manuscript.dockSide, 'left');
  assert.equal(loaded.modes.manuscript.selectedResearchModuleId, 'org.omi.mathematics');
  assert.equal(loaded.modes.proofreading.proofreadingTool, 'comments');
  assert.equal(readWorkspacePreferences('bob', storage).modes.manuscript.selectedResearchModuleId, null);
  loaded.modes.manuscript = defaultWorkspacePreferences().modes.manuscript;
  assert.ok(saveWorkspacePreferences('alice', loaded, storage));
  assert.equal(readWorkspacePreferences('alice', storage).modes.proofreading.proofreadingTool, 'comments');
  assert.equal(readWorkspacePreferences('alice', storage).modes.manuscript.dockSide, 'right');
});

test('integrated DTP reuses its native serializers without overwriting legacy keys or other accounts', () => {
  const storage = memoryStorage();
  savePublicationDockWidth(390, storage);
  const original = storage.getItem(PUBLICATION_WORKSPACE_STORAGE_KEY);
  const alice = publicationPreferenceStorage('alice', storage);
  const bob = publicationPreferenceStorage('bob', storage);
  assert.equal(readPublicationDockWidth(alice), 390);
  savePublicationDockWidth(460, alice);
  assert.equal(readPublicationDockWidth(alice), 460);
  assert.equal(readPublicationDockWidth(bob), 390);
  assert.equal(storage.getItem(PUBLICATION_WORKSPACE_STORAGE_KEY), original);
  const layout = readPublicationWorkspacePreferences(alice);
  savePublicationWorkspacePreferences({ ...layout, preset: 'press' }, alice);
  assert.equal(readPublicationWorkspacePreferences(alice).preset, 'press');
  assert.equal(readPublicationWorkspacePreferences(bob).preset, 'layout');
  assert.equal(storage.getItem(PUBLICATION_ARRANGEMENT_KEY), null);
  alice.setItem('unexpected', 'never');
  assert.equal(alice.getItem('unexpected'), null);
});
