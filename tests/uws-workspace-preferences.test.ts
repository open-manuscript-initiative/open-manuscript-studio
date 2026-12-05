import assert from 'node:assert/strict';
import test from 'node:test';
import { applyNamedWorkspaceLayout, deleteNamedWorkspaceLayout, saveNamedWorkspaceLayout, normalizeWorkspacePreferences, defaultWorkspacePreferences, readWorkspacePreferences, saveWorkspacePreferences } from '../src/workspace/preferences';
import { addNamedPublicationLayout, deleteNamedPublicationLayout, readNamedPublicationLayouts, writeNamedPublicationLayouts, NAMED_PUBLICATION_LAYOUTS_KEY } from '../src/workspace/namedPublicationLayouts';
import { visiblePublicationGroups, visiblePublicationRibbonTool, activePublicationArrangement, normalizePublicationArrangement, defaultPublicationWorkspacePreferences } from '../src/components/publicationWorkspaceLayout';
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


test('named layouts are independent immutable presentation snapshots scoped to mode and account', () => {
  const storage = memoryStorage();
  const initial = defaultWorkspacePreferences();
  initial.modes.manuscript.dockWidth = 480;
  initial.modes.manuscript.hiddenResearchModuleIds = ['genealogy'];
  const saved = saveNamedWorkspaceLayout(initial, 'manuscript', '  Research  ')!;
  assert.ok(saved);
  assert.equal(saved.layouts[0]!.name, 'Research');
  assert.equal(saveNamedWorkspaceLayout(saved, 'manuscript', 'Research'), null);
  assert.equal(saveNamedWorkspaceLayout(saved, 'manuscript', ' '), null);
  assert.equal(saveNamedWorkspaceLayout(saved, 'manuscript', 'x'.repeat(61)), null);
  assert.equal(applyNamedWorkspaceLayout(saved, 'proofreading', 'Research'), null);
  saved.modes.manuscript.dockWidth = 260;
  saved.modes.manuscript.hiddenResearchModuleIds = [];
  const restored = applyNamedWorkspaceLayout(saved, 'manuscript', 'Research')!;
  assert.equal(restored.modes.manuscript.dockWidth, 480);
  assert.deepEqual(restored.modes.manuscript.hiddenResearchModuleIds, ['genealogy']);
  assert.equal(restored.modes.proofreading.dockWidth, 260);
  assert.ok(saveWorkspacePreferences('alice', restored, storage));
  assert.equal(readWorkspacePreferences('alice', storage).layouts.length, 1);
  assert.deepEqual(readWorkspacePreferences('bob', storage).layouts, []);
  assert.equal(deleteNamedWorkspaceLayout(restored, 'manuscript', 'Research')!.layouts.length, 0);
  assert.equal(restored.layouts.length, 1);
});

test('named layout normalization rejects foreign modes and duplicate names and clamps presentation data', () => {
  const state = normalizeWorkspacePreferences({ version: 1, layouts: [
    { mode: 'publication', name: 'Unsupported', view: {} },
    { mode: 'proofreading', name: 'Review', view: { dockWidth: 9999, visiblePanels: ['history', 'bogus'], hiddenResearchModuleIds: ['genealogy'], grant: 'ignored' } },
    { mode: 'proofreading', name: 'Review', view: { dockWidth: 200 } },
  ] });
  assert.equal(state.layouts.length, 1);
  const view = state.layouts[0]!.view;
  assert.equal(view.dockWidth, 680);
  assert.deepEqual(view.visiblePanels, ['history']);
  assert.deepEqual(view.hiddenResearchModuleIds, []);
  assert.equal('grant' in view, false);
  let many = defaultWorkspacePreferences();
  for (let i = 0; i < 20; i++) many = saveNamedWorkspaceLayout(many, 'manuscript', 'Layout ' + i)!;
  assert.equal(saveNamedWorkspaceLayout(many, 'manuscript', 'Too many'), null);
});


test('named DTP layouts preserve effective arrangement and width, and never leak legacy or another account names', () => {
  const storage = memoryStorage();
  storage.setItem(NAMED_PUBLICATION_LAYOUTS_KEY, JSON.stringify({ version: 1, layouts: [{ name: 'Unscoped', preferences: defaultPublicationWorkspacePreferences(), dockWidth: 260 }] }));
  const alice = publicationPreferenceStorage('alice', storage);
  const bob = publicationPreferenceStorage('bob', storage);
  assert.deepEqual(readNamedPublicationLayouts(alice), []);
  const press = { ...defaultPublicationWorkspacePreferences(), preset: 'press' as const };
  const named = addNamedPublicationLayout([], ' Press ', press, 420)!;
  assert.equal(named[0]!.name, 'Press');
  assert.equal(activePublicationArrangement(named[0]!.preferences).groupOrder[0], 'delivery');
  assert.equal(named[0]!.dockWidth, 420);
  assert.ok(writeNamedPublicationLayouts(named, alice));
  assert.deepEqual(readNamedPublicationLayouts(alice), named);
  assert.deepEqual(readNamedPublicationLayouts(bob), []);
  assert.equal(addNamedPublicationLayout(named, 'Press', press, 400), null);
  assert.equal(addNamedPublicationLayout(named, 'Bad' + String.fromCharCode(0), press, 400), null);
  assert.ok(writeNamedPublicationLayouts(deleteNamedPublicationLayout(named, 'Press')!, alice));
  assert.deepEqual(readNamedPublicationLayouts(alice), []);
  const key = 'omi.studio.publication:alice:' + NAMED_PUBLICATION_LAYOUTS_KEY;
  storage.setItem(key, '{"version":2}');
  assert.equal(writeNamedPublicationLayouts(named, alice), false);
  assert.equal(storage.getItem(key), '{"version":2}');
});

test('DTP ribbon visibility is bounded and keeps workspace settings accessible', () => {
  const arrangement = normalizePublicationArrangement({ hiddenGroups: ['layout', 'text', 'invalid', 'text'], hiddenTools: ['workspace', 'save', 'invalid', 'save'] });
  assert.deepEqual(arrangement.hiddenGroups, ['text']);
  assert.deepEqual(arrangement.hiddenTools, ['save']);
  assert.ok(visiblePublicationGroups(arrangement).includes('layout'));
  assert.ok(!visiblePublicationGroups(arrangement).includes('text'));
  assert.ok(visiblePublicationRibbonTool('workspace', arrangement));
  assert.ok(!visiblePublicationRibbonTool('save', arrangement));
  assert.ok(visiblePublicationRibbonTool('export', arrangement));
});
