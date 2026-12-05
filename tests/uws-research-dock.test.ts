import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { builtinModuleManifests } from '../src/modules/catalog';
import { resolveResearchDockModules, moveResearchDockModule } from '../src/workspace/researchDock';

test('research dock intersects known navigation contributions, enabled policy and active choices', () => {
  const [a, b, c] = builtinModuleManifests;
  const policy = { revision: 3, enabledModuleIds: [a.id, b.id] };
  const preferences = { workspaceId: 'default', activeModuleIds: [a.id, c.id, 'unknown'] };
  assert.deepEqual(resolveResearchDockModules(builtinModuleManifests, policy, preferences, [c.id, 'unknown', b.id, a.id]).map(module => module.id), [a.id]);
  assert.deepEqual(resolveResearchDockModules(builtinModuleManifests, { revision: 0, enabledModuleIds: [] }, preferences, [a.id]), []);
});

test('dock order is deduplicated and appends newly authorized selections', () => {
  const [a, b, c] = builtinModuleManifests;
  const ids = [a.id, b.id, c.id];
  const result = resolveResearchDockModules(builtinModuleManifests, { revision: 2, enabledModuleIds: ids }, { workspaceId: 'default', activeModuleIds: ids }, [b.id, b.id, 'unknown']);
  assert.deepEqual(result.map(module => module.id), [b.id, a.id, c.id]);
  assert.deepEqual(moveResearchDockModule(ids, b.id, -1), [b.id, a.id, c.id]);
  assert.deepEqual(moveResearchDockModule(ids, a.id, -1), ids);
  assert.deepEqual(moveResearchDockModule(ids, 'unknown', 1), ids);
  assert.deepEqual(ids, [a.id, b.id, c.id]);
});

test('dock uses lazy shared manager and removes inactive panel when proofreading or menu is open', () => {
  const source = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  assert.match(source('src/components/ResearchDock.tsx'), /lazy\(\(\) => import\('\.\.\/modules\/ModuleManagerPanel'\)/);
  assert.match(source('src/components/ManuscriptWorkspaceShell.tsx'), /researchAvailable && researchOpen && !proofingPanelOpen && !menuOpen && !authoringSuspended/);
  const manager = source('src/modules/ModuleManagerPanel.tsx');
  assert.match(manager, /if \(dock\) \{[\s\S]*?setPolicyLoaded\(true\);\s*return;/);
  assert.match(manager, /dockModules\.filter\(module => module.id === selected\?\.id\)/);
  assert.match(manager, /key=\{userId \+ ':' \+ workspaceId\}/);
});
