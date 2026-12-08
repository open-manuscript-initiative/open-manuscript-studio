import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { STUDIO_UI_LOCALES } from '../src/i18n/platformLocales';
import { getWorkspaceSwitcherCopy } from '../src/i18n/workspaceSwitcher';
import { workspaceIds } from '../src/workspace/registry';

test('workspace switcher labels cover all interface locales and stable IDs', () => {
  for (const locale of STUDIO_UI_LOCALES) {
    const copy = getWorkspaceSwitcherCopy(locale);
    assert.ok(copy.switcher.trim(), locale);
    assert.ok(copy.pending.trim(), locale);
    assert.ok(copy.printPreview.trim(), locale);
    assert.deepEqual(Object.keys(copy.modes), [...workspaceIds]);
    assert.ok(workspaceIds.every(id => copy.modes[id].trim()), locale);
    assert.equal(new Set(Object.values(copy.modes)).size, workspaceIds.length, locale);
  }
  assert.equal(getWorkspaceSwitcherCopy('hu-HU').printPreview, 'Nyomtatási előnézet');
  assert.equal(getWorkspaceSwitcherCopy('hu-HU').modes.proofreading, 'Korrektúra');
  assert.equal(getWorkspaceSwitcherCopy('de-DE').switcher, 'Arbeitsbereich');
  assert.deepEqual(getWorkspaceSwitcherCopy('unknown'), getWorkspaceSwitcherCopy('en'));
});

test('workspace switcher is bound to the existing tab proofing state, not a new document session', () => {
  const header = readFileSync(new URL('../src/components/Header.tsx', import.meta.url), 'utf8');
  assert.match(header, /<WorkspaceSwitcher active=\{publicationActive \? 'publication' : proofingPanelOpen \? 'proofreading' : 'manuscript'\}/);
  assert.match(header, /available=\{publicationAvailable \? \['manuscript', 'proofreading', 'publication'\] : \['manuscript', 'proofreading'\]\}/);
  assert.match(header, /if \(!useStudioStore.getState\(\).proofingPanelOpen\) toggleProofingPanel\(\)/);
  assert.match(header, /if \(useStudioStore.getState\(\).proofingPanelOpen\) closeProofingPanel\(\)/);
  const switcher = readFileSync(new URL('../src/components/WorkspaceSwitcher.tsx', import.meta.url), 'utf8');
  assert.match(switcher, /if \(!enabled\) return;/);
  assert.doesNotMatch(switcher, /loadManuscript|checkpoint\(|createWorkspaceDocumentSession\(|saveWorkspacePreferences\(/);
});
