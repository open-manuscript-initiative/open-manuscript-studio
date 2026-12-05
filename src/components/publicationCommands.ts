import type { PublicationToolId } from './publicationWorkspaceLayout';

export const publicationCommandCategories = ['document', 'layout', 'typography', 'objects', 'tables', 'publishing', 'view', 'workspace', 'integrations'] as const;
export type PublicationCommandCategory = typeof publicationCommandCategories[number];

/** Stable command identities shared by the toolbar, menus and future shortcuts.
 * Availability is explicit and independent of the current UI arrangement. */
export const publicationCommandDefinitions = {
  styles: { category: 'document' },
  save: { category: 'document' },
  reset: { category: 'document' },
  pageStyles: { category: 'layout', printOnly: true },
  thumbnails: { category: 'layout', printOnly: true },
  page: { category: 'layout', printOnly: true },
  margins: { category: 'layout', printOnly: true },
  paragraphStyles: { category: 'typography' },
  typography: { category: 'typography' },
  frames: { category: 'objects' },
  resources: { category: 'objects' },
  tableStyles: { category: 'tables' },
  proofing: { category: 'publishing', printOnly: true },
  export: { category: 'publishing', compact: true },
  view: { category: 'view' },
  units: { category: 'view' },
  ruler: { category: 'view' },
  presentation: { category: 'view' },
  workspace: { category: 'workspace' },
  ojs: { category: 'integrations' },
} as const satisfies Record<PublicationToolId, { category: PublicationCommandCategory; printOnly?: boolean; compact?: boolean }>;

export interface PublicationCommandContext {
  viewMode: 'print' | 'html';
  previewOnly: boolean;
  presentation: boolean;
  matterToolsOpen: boolean;
}
export interface PublicationCommand {
  id: PublicationToolId;
  category: PublicationCommandCategory;
  label: string;
  enabled: boolean;
  active?: boolean;
  execute: () => void;
}
export type PublicationCommandRegistry = Record<PublicationToolId, PublicationCommand>;

export function publicationCommandAvailable(id: PublicationToolId, context: PublicationCommandContext): boolean {
  const definition: { category: PublicationCommandCategory; printOnly?: boolean; compact?: boolean } = publicationCommandDefinitions[id];
  return !context.presentation && !context.matterToolsOpen
    && (!context.previewOnly || definition.compact === true)
    && (!definition.printOnly || context.viewMode === 'print');
}

export function createPublicationCommandRegistry(
  context: PublicationCommandContext,
  names: Record<PublicationToolId, string>,
  handlers: Record<PublicationToolId, () => void>,
  active: Partial<Record<PublicationToolId, boolean>> = {},
): PublicationCommandRegistry {
  const ids = Object.keys(publicationCommandDefinitions) as PublicationToolId[];
  return Object.fromEntries(ids.map(id => [id, {
    id, category: publicationCommandDefinitions[id].category, label: names[id],
    enabled: publicationCommandAvailable(id, context), active: active[id], execute: handlers[id],
  }])) as PublicationCommandRegistry;
}

export function executePublicationCommand(registry: PublicationCommandRegistry, id: PublicationToolId): boolean {
  const command = registry[id];
  if (!command?.enabled) return false;
  command.execute();
  return true;
}
