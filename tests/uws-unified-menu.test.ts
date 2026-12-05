import assert from 'node:assert/strict';
import { Schema } from '@tiptap/pm/model';
import { EditorState } from '@tiptap/pm/state';
import { history, undo, redo } from '@tiptap/pm/history';
import { editorHistoryAvailable, runEditorHistoryCommand, type EditorHistoryTarget, type EditorHistoryActions } from '../src/editor/editorHistoryCommands';
import { getEditorHistoryCopy } from '../src/i18n/editorHistory';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createPublicationCommandRegistry, publicationCommandDefinitions } from '../src/components/publicationCommands';
import type { PublicationToolId } from '../src/components/publicationWorkspaceLayout';
import { legacyMenuCategories, publicationMenuCategories, workspaceMenuCategories, type LegacyMenuRoute } from '../src/workspace/registry';
import { availableDirectWorkspaceRoutes, buildUnifiedMenu, executeUnifiedMenuEntry, legacyStudioViews, isLegacyStudioView } from '../src/workspace/unifiedMenu';
import { getWorkspaceMenuLabels } from '../src/i18n/workspaceMenuLabels';

const ids = Object.keys(publicationCommandDefinitions) as PublicationToolId[];
const routeLabels = Object.fromEntries(Object.keys(legacyMenuCategories).map(route => [route, route])) as Record<LegacyMenuRoute, string>;
function fixture(viewMode: 'print' | 'html' = 'print') {
  const calls: string[] = [];
  const registry = createPublicationCommandRegistry({ viewMode, previewOnly: false, presentation: false, matterToolsOpen: false },
    Object.fromEntries(ids.map(id => [id, id])) as Record<PublicationToolId, string>,
    Object.fromEntries(ids.map(id => [id, () => { calls.push(id); }])) as Record<PublicationToolId, () => void>);
  return { calls, registry };
}

test('unified DTP menu has one namespaced entry per command and visible route', () => {
  const { registry } = fixture();
  const routes = availableDirectWorkspaceRoutes({ role: 'general', hasUser: true, hasAssignment: true });
  const commands = buildUnifiedMenu(registry, [...routes, 'document'], routeLabels);
  assert.equal(commands.length, ids.length + routes.length);
  assert.equal(new Set(commands.map(command => command.id)).size, commands.length);
  for (const command of commands) {
    assert.equal(command.category, command.kind === 'publication' ? publicationMenuCategories[command.command] : command.kind === 'route' ? legacyMenuCategories[command.route] : 'edit');
  }
  assert.ok(commands.some(command => command.id === 'route:document'));
  assert.ok(commands.some(command => command.id === 'publication:save'));
  assert.ok(!commands.some(command => String(command.id) === 'route:publication-editor'));
  for (const locale of ['en', 'hu', 'de']) assert.deepEqual(Object.keys(getWorkspaceMenuLabels(locale).categories), [...workspaceMenuCategories]);
});

test('direct legacy routes respect existing role visibility and contextual availability', () => {
  const routes = availableDirectWorkspaceRoutes({ role: 'reviewer', hasUser: true, hasAssignment: false });
  assert.ok(routes.includes('notes'));
  assert.ok(routes.includes('history'));
  assert.ok(!routes.includes('assignments'));
  assert.ok(!routes.includes('publication'));
  assert.ok(!routes.includes('validation'));
  assert.deepEqual(availableDirectWorkspaceRoutes({ role: 'general', hasUser: false, hasAssignment: true }), []);
  assert.ok(legacyStudioViews.every(isLegacyStudioView));
  assert.equal(isLegacyStudioView('modules'), false);
  assert.equal(isLegacyStudioView('help'), false);
});

test('menu delegates to the existing owner and respects disabled DTP commands', () => {
  const { calls, registry } = fixture('html');
  const menu = buildUnifiedMenu(registry, ['document'], routeLabels);
  const opened: string[] = [];
  const open = (route: string) => { opened.push(route); return true; };
  assert.equal(executeUnifiedMenuEntry(menu.find(entry => entry.id === 'publication:pageStyles')!, registry, open), false);
  assert.equal(executeUnifiedMenuEntry(menu.find(entry => entry.id === 'publication:typography')!, registry, open), true);
  assert.equal(executeUnifiedMenuEntry(menu.find(entry => entry.id === 'route:document')!, registry, open), true);
  assert.deepEqual(calls, ['typography']);
  assert.deepEqual(opened, ['document']);
  assert.equal(executeUnifiedMenuEntry(menu.find(entry => entry.id === 'route:document')!, registry), false);
});

test('desktop menu reuses legacy panels and direct navigation has a scoped request', () => {
  const source = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  assert.ok(source('src/components/StudioMenu.tsx').includes('workspaceMenuCategories.map(category =>'));
  assert.ok(source('src/components/StudioMenu.tsx').includes('legacyMenuCategories[route as LegacyMenuRoute] === category'));
  assert.ok(source('src/components/StudioMenu.tsx').includes('useState<StudioMenuView | null>(initialView ?? null)'));
  assert.ok(source('src/App.tsx').includes('menuRoute?.tabId === activeDesktopTabId'));
  assert.ok(source('src/components/AppLayout.tsx').includes('!directRoutes.includes(route) || !publicationActive || menuOpen'));
  assert.ok(source('src/components/PublicationCommandMenu.tsx').includes('executeUnifiedMenuEntry(command, registry, navigation?.open, history)'));
  assert.ok(source('src/components/StudioMenuWithHelp.tsx').includes('availableDirectWorkspaceRoutes('));
});


test('unrelated document and account scopes cannot expose previous external assignment routes', () => {
  const source = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(source, /matchesExternalWorkspaceScope\(externalHandoffScope, menuUserId, activeManuscriptId, hasOpenDocument\)/);
  for (const name of ['storedOjsAssignment', 'storedOmpAuthorAssignment', 'storedWorkflowContext']) {
    assert.ok(source.includes('handoffActive ? ' + name + ' : null'));
  }
  assert.ok(source.includes('handoffActive ? storedOjsContributors : []'));
  assert.equal(source.split('bindExternalHandoff(manuscript.id);').length - 1, 2);
  assert.ok(source.includes('hasAssignment={Boolean(ojsAssignment)}'));
  assert.ok(source.includes("key={menuScopeKey + ':' + (retainedDocumentRoute ? 'document' : activeMenuRoute ?? 'legacy-menu')}"));
  assert.ok(source.includes('key={menuScopeKey}'));
});


test('legacy menu survives a local replacement, while external assignment panels remain scoped', () => {
  const source = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  assert.match(source('src/App.tsx'), /const menuScopeKey = JSON\.stringify\(\[menuUserId\]\)/);
  assert.match(source('src/App.tsx'), /menuRoute\?\.route === 'document' && menuRoute.userId === menuUserId/);
  assert.match(source('src/components/StudioMenu.tsx'), /<OjsAssignmentPanel key=\{JSON\.stringify\(\[manuscriptId, ojsAssignment.actorMode, ojsAssignment.context.grant\]\)\}/);
  assert.match(source('src/components/StudioMenuWithHelp.tsx'), /<OmpRevisionAction key=\{JSON\.stringify\(\[manuscript.id, ompAuthorContext.id\]\)\}/);
  assert.match(source('src/components/StudioMenuWithHelp.tsx'), /manuscript.id !== manuscriptId/);
});


function historyOwner() {
  const schema = new Schema({ nodes: { doc: { content: 'paragraph+' }, paragraph: { content: 'text*' }, text: {} } });
  let state = EditorState.create({ schema, doc: schema.node('doc', null, [schema.node('paragraph', null, schema.text('Original'))]), plugins: [history()] });
  let writes = 0, focuses = 0;
  const dom = { isConnected: true, blocked: false, closest: () => dom.blocked ? {} as Element : null };
  const owner: EditorHistoryTarget & { isDestroyed: boolean; isEditable: boolean } = {
    isDestroyed: false, isEditable: true, view: { dom },
    can: () => ({ undo: () => undo(state), redo: () => redo(state) }),
    commands: {
      undo: () => undo(state, tr => { writes++; state = state.apply(tr); }),
      redo: () => redo(state, tr => { writes++; state = state.apply(tr); }),
      focus: () => { focuses++; return true; },
    },
  };
  return { owner, dom, read: () => state, writes: () => writes, focuses: () => focuses,
    edit: () => { state = state.apply(state.tr.insertText('Edited ', 1)); } };
}

test('history commands delegate to the current real history and reject a stale owner', () => {
  const a = historyOwner(), b = historyOwner();
  assert.equal(editorHistoryAvailable(a.owner, a.owner, 'undo'), false);
  a.edit();
  const edited = a.read(), other = b.read();
  assert.equal(editorHistoryAvailable(a.owner, a.owner, 'undo'), true);
  assert.equal(a.read(), edited); // Availability must not dispatch a transaction.
  assert.equal(runEditorHistoryCommand(a.owner, () => b.owner, 'undo'), false);
  assert.equal(a.read(), edited);
  assert.equal(runEditorHistoryCommand(a.owner, () => a.owner, 'undo'), true);
  assert.equal(a.read().doc.textContent, 'Original');
  assert.equal(editorHistoryAvailable(a.owner, a.owner, 'undo'), false);
  assert.equal(editorHistoryAvailable(a.owner, a.owner, 'redo'), true);
  assert.equal(runEditorHistoryCommand(a.owner, () => a.owner, 'redo'), true);
  assert.ok(a.read().doc.eq(edited.doc));
  assert.equal(b.read(), other);
  assert.equal(a.writes(), 2);
  assert.equal(a.focuses(), 2);
});

test('read-only, hidden, detached and destroyed history targets cannot dispatch', () => {
  for (const guard of ['readonly', 'hidden', 'detached', 'destroyed', 'missing'] as const) {
    const a = historyOwner(); a.edit(); const before = a.read();
    if (guard === 'readonly') a.owner.isEditable = false;
    if (guard === 'hidden') a.dom.blocked = true;
    if (guard === 'detached') a.dom.isConnected = false;
    if (guard === 'destroyed') a.owner.isDestroyed = true;
    const current = guard === 'missing' ? null : a.owner;
    assert.equal(editorHistoryAvailable(a.owner, current, 'undo'), false, guard);
    assert.equal(runEditorHistoryCommand(a.owner, () => current, 'undo'), false, guard);
    assert.equal(a.read(), before, guard);
    assert.equal(a.writes(), 0, guard);
  }
  const unmounted = historyOwner(); unmounted.edit();
  Object.defineProperty(unmounted.owner, 'view', { get() { throw Error('view not mounted'); } });
  assert.equal(editorHistoryAvailable(unmounted.owner, unmounted.owner, 'undo'), false);
});

test('Edit menu history is namespaced and rechecks the owner after building the menu', () => {
  const a = historyOwner(); a.edit();
  let current: EditorHistoryTarget | null = a.owner;
  const copy = getEditorHistoryCopy('hu-HU');
  const actions = (): EditorHistoryActions => Object.fromEntries((['undo', 'redo'] as const).map(kind => [kind, {
    label: copy[kind], enabled: editorHistoryAvailable(a.owner, current, kind),
    execute: () => runEditorHistoryCommand(a.owner, () => current, kind),
  }])) as EditorHistoryActions;
  const { registry } = fixture();
  const entries = buildUnifiedMenu(registry, ['document'], routeLabels, actions());
  assert.equal(entries.length, ids.length + 3);
  assert.equal(new Set(entries.map(entry => entry.id)).size, entries.length);
  const action = entries.find(entry => entry.id === 'action:edit.undo')!;
  assert.equal(action.category, 'edit');
  assert.equal(action.label, 'Visszavonás');
  current = null;
  assert.equal(executeUnifiedMenuEntry(action, registry, undefined, actions()), false);
  assert.equal(a.writes(), 0);
  current = a.owner;
  assert.equal(executeUnifiedMenuEntry(action, registry, undefined, actions()), true);
  assert.equal(a.read().doc.textContent, 'Original');
  assert.equal(getEditorHistoryCopy('de-DE').redo, 'Wiederholen');
});
