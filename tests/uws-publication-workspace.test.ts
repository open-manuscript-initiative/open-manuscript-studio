import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { canOpenLocalPublicationWorkspace, isExplicitNonMembership } from '../src/workspace/publicationWorkspaceGate';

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
  assert.match(shell, /publicationActive && !menuOpen \? publicationReader/);
  assert.match(shell, /<PublicationReaderWorkspace key=\{manuscriptId\}/);
  assert.match(shell, /<IntegratedPublicationWorkspace key=\{manuscriptId\}/);
  const integrated = source('src/components/IntegratedPublicationWorkspace.tsx');
  assert.match(integrated, /import \{ PublicationWorkspaceEntry \} from '\.\/PublicationWorkspaceEntry'/);
  assert.match(integrated, /<PublicationWorkspaceEntry key=\{userId\}/);
  assert.doesNotMatch(integrated, /<Suspense|lazy\(/);
  assert.match(integrated, /useLayoutEffect\(\(\) => registerPublicationEditor\(\), \[\]\)/);
  assert.doesNotMatch(integrated, /loadManuscript|checkpoint\(|new Editor\(/);
  const layout = source('src/components/AppLayout.tsx');
  assert.match(layout, /localPublicationAvailable && isWorkflowTaskVisible\(role.role, 'publication-editor'\)/);
  assert.match(layout, /collaborativeOwner: collaborativeOwnerActive/);
  assert.match(layout, /usePublicationWorkspaceGate\(surface === 'editor' \? scopeKey : null/);
  assert.match(layout, /publicationKey === scopeKey && !menuOpen/);
  assert.match(layout, /closePublication\(\); onOpenMenu\(\);/);
  assert.match(source('src/workspace/usePublicationWorkspaceGate.ts'), /result\?\.key === scopeKey && result\.revision === revision/);
});


test('publication routing keeps mobile read-only and desktop editing gated', async () => {
  const { publicationSurface } = await import('../src/workspace/publicationSurface');
  const context = { hasUser: true, hasOpenDocument: true, taskVisible: true,
    presentationDevice: false, viewportPreview: false, collaborativeOwner: false };
  assert.equal(publicationSurface(context), 'editor');
  assert.equal(publicationSurface({ ...context, viewportPreview: true }), null);
  assert.equal(publicationSurface({ ...context, collaborativeOwner: true }), null);
  for (const collaborativeOwner of [false, true]) {
    assert.equal(publicationSurface({ ...context, presentationDevice: true, viewportPreview: true, collaborativeOwner }), 'reader');
    for (const denied of ['hasUser', 'hasOpenDocument', 'taskVisible'] as const) {
      assert.equal(publicationSurface({ ...context, presentationDevice: true, collaborativeOwner, [denied]: false }), null);
    }
  }
  const source = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  const reader = source('src/components/PublicationReaderWorkspace.tsx');
  assert.doesNotMatch(reader, /PublicationStyleEditor|PublicationDocumentCanvas|checkpoint\(|loadManuscript|new Editor/);
  assert.match(reader, /<MobilePublicationPresentation/);
  const native = source('src/mobile/navigation/MobileLayout.tsx');
  assert.match(native, /readerKey === scopeKey && !menuOpen/);
  assert.match(native, /activeTabId \?\? null, manuscript.id/);
  assert.match(native, /hidden=\{readerActive\} inert=\{readerActive \|\| undefined\}/);
});

test('authoring and publication use the same explicit non-membership evidence', () => {
  assert.equal(isExplicitNonMembership({ status: 403, code: 'FORBIDDEN' }), true);
  for (const error of [null, new Error('offline'), { status: 403 }, { status: 404 }, { status: 401, code: 'FORBIDDEN' }, { status: 500, code: 'FORBIDDEN' }]) {
    assert.equal(isExplicitNonMembership(error), false);
  }
  const authoring = readFileSync(new URL('../src/components/ContinuousManuscriptEditor.tsx', import.meta.url), 'utf8');
  assert.match(authoring, /sessionSnapshot\?\.scope === collaborationScope \? sessionSnapshot : null/);
  assert.match(authoring, /currentManuscript\.id !== manuscriptId \|\| collaborationPending/);
  assert.match(authoring, /sectionsShareIdentity\(currentStudy\.sections, projectedStudy\)/);
  assert.match(authoring, /shareDocumentSurface=\{\(documentWide \|\| shareStudySurface\) && !collaboration && !collaborationPending\}/);
});

test('experimental explicit collaboration mode does not stage legacy editor or package writes', () => {
  const authoring = readFileSync(new URL('../src/components/ContinuousManuscriptEditor.tsx', import.meta.url), 'utf8');
  const block = readFileSync(new URL('../src/components/BlockEditor.tsx', import.meta.url), 'utf8');
  assert.match(authoring, /omi\.experimental\.explicitCollaborationAcceptance/);
  assert.match(authoring, /editable: !explicitAcceptance && member\.role !== 'VIEWER'/);
  assert.match(authoring, /if \(collaboration\?\.explicitAcceptance\) return;/);
  assert.match(authoring, /explicitAcceptance: collaboration\.explicitAcceptance/);
  assert.match(block, /if \(suspendedRef\.current \|\| collaboration\?\.explicitAcceptance\) return;/);
  assert.match(authoring, /if \(!currentUser \|\| collaborationSession\?\.explicitAcceptance \|\| !collaborationSession\?\.editable/);
});

test('experimental acceptance control is explicitly invoked and guarded against repeat and pending edits', () => {
  const authoring = readFileSync(new URL('../src/components/ContinuousManuscriptEditor.tsx', import.meta.url), 'utf8');
  assert.match(authoring, /!session\?\.explicitAcceptance \|\| acceptanceInFlight\.current \|\| suspended/);
  assert.match(authoring, /pendingChangeSet \|\| !session\.readAcceptanceEvidence\(\)/);
  assert.match(authoring, /acceptanceInFlight\.current = true;[\s\S]*await acceptCurrentCollaborationContent\(session\.readAcceptanceEvidence, true, structure\.kind === 'study'\)/);
  assert.match(authoring, /finally \{\s*acceptanceInFlight\.current = false/);
  assert.match(authoring, /activeCollaborationScope\.current === session\.scope/);
  assert.match(authoring, /disabled=\{acceptanceBusy \|\| pendingAcceptanceChanges\}/);
  assert.match(authoring, /onClick=\{\(\) => void acceptSynchronizedText\(\)\}/);
  assert.match(authoring, /structure\.kind === 'volume' && !explicitMutationLock/);
});

test('explicit acceptance mutation leases isolate manuscript identities and release independently', async () => {
  const { registerExplicitAcceptanceOwner, isExplicitAcceptanceMutationBlocked } = await import('../src/editor/publicationEditorActivity');
  const first = registerExplicitAcceptanceOwner('lease-test-a');
  const second = registerExplicitAcceptanceOwner('lease-test-a');
  try {
    assert.equal(isExplicitAcceptanceMutationBlocked('lease-test-a'), true);
    assert.equal(isExplicitAcceptanceMutationBlocked('lease-test-b'), false);
    first();
    first();
    assert.equal(isExplicitAcceptanceMutationBlocked('lease-test-a'), true);
  } finally { first(); second(); }
  assert.equal(isExplicitAcceptanceMutationBlocked('lease-test-a'), false);
});

test('semantic action callbacks check the explicit acceptance lease before mutation', () => {
  for (const name of ['noteActions', 'noteRichTextActions', 'noteCitationActions', 'crossReferenceActions', 'visualBlockActions', 'keywordActions', 'ojsMetadataActions', 'sectionActions']) {
    const source = readFileSync(new URL('../src/app/' + name + '.ts', import.meta.url), 'utf8');
    const callbacks = source.split('useStudioStore.setState((state) => {').slice(1);
    assert.ok(callbacks.length > 0, name);
    for (const callback of callbacks) assert.match(callback, /^\s*if \(isExplicitAcceptanceMutationBlocked\(state\.manuscript\.id\)\) return state;/, name);
  }
});

test('experimental lock covers unresolved access and async study import boundaries', () => {
  const authoring = readFileSync(new URL('../src/components/ContinuousManuscriptEditor.tsx', import.meta.url), 'utf8');
  const importing = readFileSync(new URL('../src/app/studyImportActions.ts', import.meta.url), 'utf8');
  assert.match(authoring, /explicitAcceptanceRequested && collaborationCapability !== 'disabled'/);
  assert.match(authoring, /collaborationProbe\?\.scope !== collaborationScope \|\| collaborationProbe\.kind !== 'local'/);
  assert.match(authoring, /explicitMutationLock\s*\? registerExplicitAcceptanceOwner\(manuscript\.id\)/);
  assert.match(importing, /const baseManuscript = initial\.manuscript;[\s\S]*assertCurrent\(\);\s*const source = await readOmiStudyImportSource\(file\);\s*assertCurrent\(\);/);
  assert.match(importing, /assertCurrent\(\);\s*await putAssetPayload[\s\S]*?;\s*assertCurrent\(\);/);
  assert.match(importing, /if \(!state\.hasOpenDocument \|\| state\.manuscript !== baseManuscript\s*\|\| isExplicitAcceptanceMutationBlocked\(baseManuscript\.id\)\) return state;/);
});

test('explicit acceptance protects additional local mutation paths and formatting surfaces', () => {
  const source = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  for (const name of ['clipboardActions', 'citationActions', 'localizedMetadataActions', 'documentProfileActions', 'publicationFrameActions', 'publicationMatterActions', 'scholarlyMetadataActions', 'manuscriptFrontMatterActions', 'publicationTemplateActions', 'manuscriptLanguageActions', 'publicationProfileActions']) {
    const callbacks = source('src/app/' + name + '.ts').split(/useStudioStore\.setState\((?:\(state\)|state) => \{/).slice(1);
    assert.ok(callbacks.length > 0, name);
    for (const callback of callbacks) assert.match(callback, /^\s*if \(isExplicitAcceptanceMutationBlocked\(state\.manuscript\.id\)\) return state;/, name);
  }
  assert.match(source('src/components/HeaderFormattingPanel.tsx'), /!mutationBlocked && target &&/);
  assert.match(source('src/components/RichTextToolbar.tsx'), /if \(mutationBlocked \|\|/);
  assert.match(source('src/components/CrossSectionClipboardController.tsx'), /if \(!cut \|\| isExplicitAcceptanceMutationBlocked\(state\.manuscript\.id\)\) return;/);
});


test('experimental mode guards asynchronous asset conversion and visual insertion', () => {
  const source = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  const assets = source('src/app/assetActions.ts');
  assert.match(assets, /state\.manuscript !== source \|\| source\.id !== manuscriptId/);
  assert.match(assets, /await putAssetPayload\(manuscriptId,[^;]+;\s*assertCurrent\(\);/);
  assert.match(assets, /state\.manuscript !== current \|\| isExplicitAcceptanceMutationBlocked\(current\.id\)/);
  assert.match(assets, /return applied \? changes\.length : 0/);
  const panel = source('src/components/VisualInsertPanel.tsx');
  assert.match(panel, /if \(mutationBlocked\) return/);
  assert.match(panel, /await externalizeBlocksForManuscript\(manuscript\.id, blocks\);\s*if \(!stillCurrent\(\)\) return;/);
  assert.match(source('src/app/continuousDocumentActions.ts'), /if \(isExplicitAcceptanceMutationBlocked\(state\.manuscript\.id\)\) return state;/);
});


test('explicit acceptance protects history, paragraph operations, translation and replacement', () => {
  const source = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  assert.match(source('src/app/paragraphBlockActions.ts'), /if \(isExplicitAcceptanceMutationBlocked\(state\.manuscript\.id\)\) return state;/);
  assert.match(source('src/app/translationActions.ts'), /if \(isExplicitAcceptanceMutationBlocked\(state\.manuscript\.id\)\) throw/);
  assert.match(source('src/editor/useEditorHistoryActions.ts'), /enabled: enabled && !blocked && editorHistoryAvailable/);
  assert.match(source('src/components/HeaderInsertMenu.tsx'), /disabled=\{blocked\}/);
  const search = source('src/components/SearchReplaceOverlayBase.tsx');
  assert.match(search, /key === 'h' && !isExplicitAcceptanceMutationBlocked/);
  assert.match(search, /mode === 'replace' && !objectMode && !blocked/);
  assert.match(source('src/components/SearchReplaceOverlay.tsx'), /disabled=\{blocked\}/);
});


test('collaboration transport feedback distinguishes synchronization, interruption and authorization failure', async () => {
  const { collaborationTransportMessage } = await import('../src/editor/collaborationTransportFeedback');
  const phases = ['connecting', 'synchronizing', 'synchronized', 'slow', 'disconnected', 'denied', 'unavailable'] as const;
  for (const locale of ['en', 'hu-HU', 'de-DE']) {
    const messages = phases.map(phase => collaborationTransportMessage(phase, locale));
    assert.equal(new Set(messages).size, phases.length);
    assert.ok(messages.every(message => message.length > 10));
  }
  assert.equal(collaborationTransportMessage('disconnected', 'unknown'), collaborationTransportMessage('disconnected', 'en'));
  assert.match(collaborationTransportMessage('disconnected', 'hu'), /nem feltétlenül szinkronizálódtak/);
  const source = readFileSync(new URL('../src/components/ContinuousManuscriptEditor.tsx', import.meta.url), 'utf8');
  assert.match(source, /if \(current\(\)\) setTransportFeedback\(\{ scope, phase \}\)/);
  assert.match(source, /transportFeedback\?\.scope === collaborationScope/);
  assert.match(source, /reportTransport\('slow'\), 15000/);
  assert.match(source, /cancelled = true; stopDeadline\(\); owned\?\.provider\.destroy\(\)/);
  assert.match(source, /collaborationProbe\.kind !== 'local' && !suspended/);
});
