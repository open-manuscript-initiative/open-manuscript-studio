import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { workspaceRegions } from '../src/workspace/regions';
import { publicationWorkspaceRegions } from '../src/components/publicationWorkspaceLayout';

const source = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('authoring and DTP use the same presentation-region vocabulary', () => {
  assert.equal(workspaceRegions, publicationWorkspaceRegions);
  const publication = source('src/components/PublicationStyleEditor.tsx');
  for (const region of ['shell', 'controls', 'canvas', 'dock']) {
    assert.ok(publication.includes('data-studio-workspace-region={publicationWorkspaceRegions.' + region + '}'));
    assert.ok(publication.includes('data-publication-workspace-region={publicationWorkspaceRegions.' + region + '}'));
  }
  assert.ok(source('src/components/Header.tsx').includes('data-studio-workspace-region={workspaceRegions.controls}'));
  assert.ok(source('src/components/EditorPane.tsx').includes('data-studio-workspace-region={workspaceRegions.canvas}'));
  assert.ok(source('src/components/DesktopDocumentOutline.tsx').includes('data-studio-workspace-region={workspaceRegions.inspector}'));
  assert.ok(source('src/components/ProofingPanel.tsx').includes('data-studio-workspace-region={workspaceRegions.dock}'));
});

test('one stable authoring canvas and declarative panel ownership replace global DOM lookup', () => {
  const shell = source('src/components/ManuscriptWorkspaceShell.tsx');
  const header = source('src/components/Header.tsx');
  const app = source('src/App.tsx');
  assert.match(shell, /\{children\}\s*\{!publicationActive && outlineOpen \? <DesktopDocumentOutline[\s\S]*?\{!publicationActive && proofingPanelOpen \? <ProofingPanel/);
  assert.doesNotMatch(shell, /checkpoint\(|loadManuscript|new Editor\(|useEditor\(/);
  assert.doesNotMatch(header, /document\.querySelector<HTMLElement>\('\.focus-workspace'\)|createPortal\(/);
  assert.match(app, /<ManuscriptWorkspaceShell menuOpen=\{menuOpen\}><EditorPane ojsContributors=\{ojsContributors\} \/><\/ManuscriptWorkspaceShell>/);
  assert.match(app, /<MobileLayout[\s\S]*?<div className="focus-workspace">\s*<EditorPane/);
  assert.equal((source('src/components/EditorPane.tsx').match(/<ContinuousManuscriptEditor\b/g) ?? []).length, 1);
});
