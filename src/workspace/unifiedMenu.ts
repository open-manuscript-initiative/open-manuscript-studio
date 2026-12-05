import { isWorkflowTaskVisible, type WorkflowRole } from '../model/workflowRole';
import { executePublicationCommand, type PublicationCommandCategory, type PublicationCommandRegistry } from '../components/publicationCommands';
import type { PublicationToolId } from '../components/publicationWorkspaceLayout';
import { legacyMenuCategories, publicationMenuCategories, workspaceMenuCategories, type LegacyMenuRoute, type WorkspaceMenuCategory } from './registry';
import type { EditorHistoryActions, EditorHistoryKind } from '../editor/editorHistoryCommands';

export const legacyStudioViews = [
  'document', 'manuscript', 'contributors', 'translations', 'notes', 'references', 'history',
  'validation', 'editorial-workflow', 'assignments', 'signatures', 'publication-editor',
  'publication', 'tools', 'settings', 'account', 'interface-language',
] as const;
export type LegacyStudioView = typeof legacyStudioViews[number];
export function isLegacyStudioView(route: LegacyMenuRoute): route is LegacyStudioView {
  return (legacyStudioViews as readonly LegacyMenuRoute[]).includes(route);
}

/** DTP is already open and Play feedback is mobile-only. Those routes retain
 * their original compatibility navigation; neither is a second DTP entry. */
export type DirectWorkspaceRoute = Exclude<LegacyMenuRoute, 'publication-editor' | 'google-play-feedback'>;
export interface LegacyRouteContext {
  role: WorkflowRole;
  hasUser: boolean;
  hasAssignment: boolean;
}
export function availableDirectWorkspaceRoutes(context: LegacyRouteContext): DirectWorkspaceRoute[] {
  if (!context.hasUser) return [];
  return (Object.keys(legacyMenuCategories) as LegacyMenuRoute[]).filter((route): route is DirectWorkspaceRoute => {
    if (route === 'publication-editor' || route === 'google-play-feedback') return false;
    if (route === 'assignments' && !context.hasAssignment) return false;
    if (route === 'account' || route === 'interface-language' || route === 'help' || route === 'feedback') return true;
    return isWorkflowTaskVisible(context.role, route);
  });
}

interface MenuEntryBase {
  label: string;
  enabled: boolean;
  active?: boolean;
  category: WorkspaceMenuCategory | PublicationCommandCategory;
}
export type UnifiedMenuEntry = MenuEntryBase & (
  { kind: 'publication'; id: `publication:${PublicationToolId}`; command: PublicationToolId }
  | { kind: 'route'; id: `route:${DirectWorkspaceRoute}`; route: DirectWorkspaceRoute }
  | { kind: 'history'; id: `action:edit.${EditorHistoryKind}`; command: EditorHistoryKind }
);

export function buildHistoryMenu(history: EditorHistoryActions): UnifiedMenuEntry[] {
  return (['undo', 'redo'] as const).map(command => ({ kind: 'history', id: `action:edit.${command}`,
    command, category: 'edit', label: history[command].label, enabled: history[command].enabled }));
}

/** Presentation adapter only. Labels, enabled states and handlers belong to
 * existing command/route owners. No arbitrary action strings or DOM clicks. */
export function buildUnifiedMenu(
  registry: PublicationCommandRegistry,
  routes: readonly DirectWorkspaceRoute[],
  labels: Record<LegacyMenuRoute, string>,
  history?: EditorHistoryActions,
): UnifiedMenuEntry[] {
  const commands: UnifiedMenuEntry[] = Object.values(registry).map(command => ({
    kind: 'publication', id: `publication:${command.id}`, command: command.id,
    category: publicationMenuCategories[command.id], label: command.label,
    enabled: command.enabled, active: command.active,
  }));
  for (const route of new Set(routes)) {
    commands.push({ kind: 'route', id: `route:${route}`, route,
      category: legacyMenuCategories[route], label: labels[route], enabled: true });
  }
  if (history) commands.push(...buildHistoryMenu(history));
  return workspaceMenuCategories.flatMap(category => commands.filter(command => command.category === category));
}

export function executeUnifiedMenuEntry(entry: UnifiedMenuEntry, registry: PublicationCommandRegistry,
  openRoute?: (route: DirectWorkspaceRoute) => boolean, history?: EditorHistoryActions): boolean {
  if (!entry.enabled) return false;
  if (entry.kind === 'history') {
    const action = history?.[entry.command];
    return action?.enabled ? action.execute() : false;
  }
  return entry.kind === 'publication'
    ? executePublicationCommand(registry, entry.command)
    : openRoute?.(entry.route) ?? false;
}
