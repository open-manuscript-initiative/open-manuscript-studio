import assert from 'node:assert/strict';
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
    assert.equal(command.category, command.kind === 'publication' ? publicationMenuCategories[command.command] : legacyMenuCategories[command.route]);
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
  assert.ok(source('src/components/PublicationCommandMenu.tsx').includes('executeUnifiedMenuEntry(command, registry, navigation?.open)'));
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
