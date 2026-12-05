/**
 * DTP-01: presentation-only workspace state. Never store these preferences
 * in OmiManuscript, publication templates or publication export settings.
 */
export const publicationPanelIds = [
  'styles', 'paragraphStyles', 'tableStyles', 'pageStyles', 'page', 'margins',
  'typography', 'proofing', 'export', 'thumbnails', 'units', 'view', 'resources', 'workspace',
] as const;
export type PublicationWorkspacePanel = (typeof publicationPanelIds)[number];

export const publicationWorkspaceRegions = {
  shell: 'shell',
  controls: 'controls',
  canvas: 'canvas',
  inspector: 'inspector',
  dock: 'dock',
} as const;

export const PUBLICATION_DOCK_WIDTH = { min: 194, max: 680, default: 260 } as const;
export const PUBLICATION_WORKSPACE_STORAGE_KEY = 'omi.publication.workspace.v1';

type WorkspaceStorage = Pick<Storage, 'getItem' | 'setItem'>;

export function normalizePublicationDockWidth(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return PUBLICATION_DOCK_WIDTH.default;
  return Math.max(PUBLICATION_DOCK_WIDTH.min, Math.min(PUBLICATION_DOCK_WIDTH.max, Math.round(value)));
}

export function readPublicationDockWidth(storage?: WorkspaceStorage): number {
  try {
    const raw = (storage ?? globalThis.localStorage)?.getItem(PUBLICATION_WORKSPACE_STORAGE_KEY);
    if (!raw) return PUBLICATION_DOCK_WIDTH.default;
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || !('version' in value) || value.version !== 1 ||
        !('dockWidth' in value)) return PUBLICATION_DOCK_WIDTH.default;
    return normalizePublicationDockWidth(value.dockWidth);
  } catch {
    return PUBLICATION_DOCK_WIDTH.default;
  }
}

export function savePublicationDockWidth(width: number, storage?: WorkspaceStorage): void {
  try {
    (storage ?? globalThis.localStorage)?.setItem(PUBLICATION_WORKSPACE_STORAGE_KEY,
      JSON.stringify({ version: 1, dockWidth: normalizePublicationDockWidth(width) }));
  } catch {
    // Private mode, disabled or full storage must not interrupt typesetting.
  }
}

export function publicationPanelAvailable(panel: PublicationWorkspacePanel, previewOnly: boolean): boolean {
  return !previewOnly || panel === 'export';
}


export const publicationToolGroups = ['text', 'pages', 'layout', 'delivery'] as const;
export type PublicationToolGroupId = typeof publicationToolGroups[number];
export const publicationTools = {
  text: ['styles', 'paragraphStyles', 'tableStyles', 'typography'],
  pages: ['pageStyles', 'thumbnails', 'page', 'margins'],
  layout: ['proofing', 'resources', 'view', 'units', 'ruler', 'presentation', 'frames', 'workspace'],
  delivery: ['save', 'export', 'ojs', 'reset'],
} as const;
export type PublicationToolId = typeof publicationTools[PublicationToolGroupId][number];
export type PublicationWorkspacePreset = 'layout' | 'typography' | 'graphics' | 'scholarly' | 'press' | 'custom';
export const publicationWorkspacePresets: readonly PublicationWorkspacePreset[] = ['layout', 'typography', 'graphics', 'scholarly', 'press', 'custom'];
export interface PublicationWorkspaceArrangement {
  groupOrder: PublicationToolGroupId[];
  toolOrder: Record<PublicationToolGroupId, PublicationToolId[]>;
  dockSide: 'left' | 'right';
  hiddenGroups?: PublicationToolGroupId[];
  hiddenTools?: PublicationToolId[];
}
export interface PublicationWorkspacePreferences {
  preset: PublicationWorkspacePreset;
  custom: PublicationWorkspaceArrangement;
}
export const PUBLICATION_ARRANGEMENT_KEY = 'omi.publication.arrangement.v1';

export function normalizeWorkspaceOrder<T extends string>(value: unknown, defaults: readonly T[]): T[] {
  const valid = Array.isArray(value) ? value.filter((item): item is T => defaults.includes(item as T)) : [];
  return [...new Set([...valid, ...defaults])];
}
export function normalizePublicationArrangement(value: unknown): PublicationWorkspaceArrangement {
  const raw = value && typeof value === 'object' ? value as Partial<PublicationWorkspaceArrangement> : {};
  const hiddenGroups = Array.isArray(raw.hiddenGroups) ? [...new Set(raw.hiddenGroups.filter(id => id !== 'layout' && publicationToolGroups.includes(id)))] : [];
  const allTools: readonly PublicationToolId[] = Object.values(publicationTools).flat();
  const hiddenTools = Array.isArray(raw.hiddenTools) ? [...new Set(raw.hiddenTools.filter(id => id !== 'workspace' && allTools.includes(id)))] : [];
  return {
    ...(hiddenGroups.length ? { hiddenGroups } : {}),
    ...(hiddenTools.length ? { hiddenTools } : {}),
    groupOrder: normalizeWorkspaceOrder(raw.groupOrder, publicationToolGroups),
    toolOrder: Object.fromEntries(publicationToolGroups.map(group =>
      [group, normalizeWorkspaceOrder<PublicationToolId>(raw.toolOrder?.[group], publicationTools[group])])) as PublicationWorkspaceArrangement['toolOrder'],
    dockSide: raw.dockSide === 'left' ? 'left' : 'right',
  };
}
export function defaultPublicationWorkspacePreferences(): PublicationWorkspacePreferences {
  return { preset: 'layout', custom: normalizePublicationArrangement(undefined) };
}
export function activePublicationArrangement(prefs: PublicationWorkspacePreferences): PublicationWorkspaceArrangement {
  if (prefs.preset === 'custom') return normalizePublicationArrangement(prefs.custom);
  const base = normalizePublicationArrangement(undefined);
  const first: Record<Exclude<PublicationWorkspacePreset, 'custom'>, PublicationToolGroupId[]> = {
    layout: ['text', 'pages', 'layout', 'delivery'],
    typography: ['text', 'layout', 'pages', 'delivery'],
    graphics: ['layout', 'pages', 'text', 'delivery'],
    scholarly: ['text', 'layout', 'delivery', 'pages'],
    press: ['delivery', 'pages', 'layout', 'text'],
  };
  base.groupOrder = first[prefs.preset];
  if (prefs.preset === 'graphics') base.toolOrder.layout = normalizeWorkspaceOrder(['frames', 'resources'], publicationTools.layout);
  if (prefs.preset === 'press') base.toolOrder.delivery = normalizeWorkspaceOrder(['export'], publicationTools.delivery);
  if (prefs.preset === 'typography') base.toolOrder.text = normalizeWorkspaceOrder(['typography', 'paragraphStyles'], publicationTools.text);
  if (prefs.preset === 'scholarly') base.toolOrder.layout = normalizeWorkspaceOrder(['resources'], publicationTools.layout);
  return base;
}
export function moveWorkspaceItem<T extends string>(order: readonly T[], source: T, target: T): T[] {
  const from = order.indexOf(source), to = order.indexOf(target);
  if (from < 0 || to < 0 || from === to) return [...order];
  const next = [...order];
  next.splice(from, 1);
  next.splice(to, 0, source);
  return next;
}
export function readPublicationWorkspacePreferences(storage?: WorkspaceStorage): PublicationWorkspacePreferences {
  try {
    const raw = JSON.parse((storage ?? globalThis.localStorage)?.getItem(PUBLICATION_ARRANGEMENT_KEY) ?? 'null');
    if (!raw || raw.version !== 1) return defaultPublicationWorkspacePreferences();
    return { preset: publicationWorkspacePresets.includes(raw.preset) ? raw.preset : 'layout', custom: normalizePublicationArrangement(raw.custom) };
  } catch { return defaultPublicationWorkspacePreferences(); }
}
export function savePublicationWorkspacePreferences(prefs: PublicationWorkspacePreferences, storage?: WorkspaceStorage): void {
  try { (storage ?? globalThis.localStorage)?.setItem(PUBLICATION_ARRANGEMENT_KEY, JSON.stringify({ version: 1, preset: prefs.preset, custom: normalizePublicationArrangement(prefs.custom) })); }
  catch { /* local storage availability is not required for editing */ }
}


/** Visibility affects the ribbon only; command menus and shortcuts keep the
 * existing registry and availability checks. Settings remain recoverable. */
export function visiblePublicationGroups(arrangement: PublicationWorkspaceArrangement): PublicationToolGroupId[] {
  return arrangement.groupOrder.filter(id => id === 'layout' || !arrangement.hiddenGroups?.includes(id));
}
export function visiblePublicationRibbonTool(id: PublicationToolId, arrangement: PublicationWorkspaceArrangement): boolean {
  return id === 'workspace' || !arrangement.hiddenTools?.includes(id);
}
