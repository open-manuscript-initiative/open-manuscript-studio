import {
  activePublicationArrangement, normalizePublicationDockWidth, normalizeWorkspaceOrder,
  readPublicationDockWidth, readPublicationWorkspacePreferences,
} from '../components/publicationWorkspaceLayout';
import { readStudioModulePreferences, DEFAULT_STUDIO_WORKSPACE_ID } from '../modules/preferences';
import type { StudioModuleId } from '../modules/types';
import { workspaceIds, workspaceRegistry, type WorkspaceId, type WorkspacePanelId } from './registry';

export interface WorkspaceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}
export interface WorkspaceViewPreferences {
  dockWidth: number;
  dockSide: 'left' | 'right';
  panelOrder: WorkspacePanelId[];
  visiblePanels: WorkspacePanelId[];
  activePanel: WorkspacePanelId | null;
  /** Ordering hints, NOT an activation/installation/authorization decision.
   * Server-owned module policy remains authoritative. */
  researchModuleOrder: StudioModuleId[];
  selectedResearchModuleId: StudioModuleId | null;
  proofreadingTool: 'overview' | 'changes' | 'comments' | 'language' | 'history' | 'validation';
}
export interface WorkspacePreferences {
  version: 1;
  activeWorkspace: WorkspaceId;
  modes: Record<WorkspaceId, WorkspaceViewPreferences>;
}

const PREFIX = 'omi.studio.workspace.v1:';
export function workspacePreferencesKey(userId: string): string {
  return PREFIX + encodeURIComponent(userId);
}
function browserStorage(): WorkspaceStorage | null {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}
function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}
function moduleOrder(value: unknown): StudioModuleId[] {
  return Array.isArray(value)
    ? [...new Set(value.filter((id): id is string => typeof id === 'string'
      && id.length <= 160 && /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(id)))].slice(0, 256)
    : [];
}
function defaultMode(mode: WorkspaceId): WorkspaceViewPreferences {
  const panelOrder: WorkspacePanelId[] = [...workspaceRegistry[mode].dockPanels];
  return { dockWidth: normalizePublicationDockWidth(undefined), dockSide: 'right',
    panelOrder, visiblePanels: [...panelOrder], activePanel: panelOrder[0] ?? null, researchModuleOrder: [], selectedResearchModuleId: null, proofreadingTool: 'overview' };
}
export function defaultWorkspacePreferences(): WorkspacePreferences {
  return { version: 1, activeWorkspace: 'manuscript',
    modes: { manuscript: defaultMode('manuscript'), proofreading: defaultMode('proofreading'), publication: defaultMode('publication') } };
}

function normalizeMode(mode: WorkspaceId, raw: unknown, fallback: WorkspaceViewPreferences): WorkspaceViewPreferences {
  const source = record(raw);
  const known: readonly WorkspacePanelId[] = workspaceRegistry[mode].dockPanels;
  const panelOrder = normalizeWorkspaceOrder(source.panelOrder ?? fallback.panelOrder, known);
  const visiblePanels = Array.isArray(source.visiblePanels)
    ? [...new Set(source.visiblePanels.filter((id): id is WorkspacePanelId => known.includes(id as WorkspacePanelId)))]
    : [...fallback.visiblePanels];
  const requested = source.activePanel === undefined ? fallback.activePanel : source.activePanel;
  return {
    dockWidth: typeof source.dockWidth === 'number' && Number.isFinite(source.dockWidth)
      ? normalizePublicationDockWidth(source.dockWidth) : fallback.dockWidth,
    dockSide: source.dockSide === 'left' || source.dockSide === 'right' ? source.dockSide : fallback.dockSide,
    panelOrder, visiblePanels,
    activePanel: requested === null ? null : visiblePanels.includes(requested as WorkspacePanelId)
      ? requested as WorkspacePanelId : panelOrder.find(id => visiblePanels.includes(id)) ?? null,
    researchModuleOrder: mode === 'manuscript'
      ? moduleOrder(source.researchModuleOrder ?? fallback.researchModuleOrder) : [],
    selectedResearchModuleId: mode === 'manuscript'
      ? moduleOrder([source.selectedResearchModuleId === undefined ? fallback.selectedResearchModuleId : source.selectedResearchModuleId])[0] ?? null : null,
    proofreadingTool: mode === 'proofreading' && ['overview', 'changes', 'comments', 'language', 'history', 'validation'].includes(String(source.proofreadingTool))
      ? source.proofreadingTool as WorkspaceViewPreferences['proofreadingTool'] : 'overview',
  };
}

export function normalizeWorkspacePreferences(raw: unknown, fallback = defaultWorkspacePreferences()): WorkspacePreferences {
  const value = record(raw);
  if (value.version !== 1) return normalizeWorkspacePreferences(fallback, defaultWorkspacePreferences());
  const modes = record(value.modes);
  return { version: 1, activeWorkspace: workspaceIds.includes(value.activeWorkspace as WorkspaceId)
      ? value.activeWorkspace as WorkspaceId : fallback.activeWorkspace,
    modes: {
      manuscript: normalizeMode('manuscript', modes.manuscript, fallback.modes.manuscript),
      proofreading: normalizeMode('proofreading', modes.proofreading, fallback.modes.proofreading),
      publication: normalizeMode('publication', modes.publication, fallback.modes.publication),
    } };
}

/** Read-only migration. Never delete or rewrite the DTP keys or server module
 * cache. DTP preset/tool order/shortcuts remain owned by existing DTP readers;
 * only the common dock geometry is seeded here. The legacy device-wide DTP
 * geometry is non-content UI state; module ordering is strictly user-scoped. */
export function migrateLegacyWorkspacePreferences(userId: string, storage: WorkspaceStorage | null): WorkspacePreferences {
  const next = defaultWorkspacePreferences();
  if (!storage) return next;
  next.modes.publication.dockWidth = readPublicationDockWidth(storage);
  next.modes.publication.dockSide = activePublicationArrangement(readPublicationWorkspacePreferences(storage)).dockSide;
  next.modes.manuscript.researchModuleOrder = moduleOrder(
    readStudioModulePreferences(userId, DEFAULT_STUDIO_WORKSPACE_ID, storage).activeModuleIds,
  );
  return next;
}

export function readWorkspacePreferences(userId: string, storage = browserStorage()): WorkspacePreferences {
  const fallback = migrateLegacyWorkspacePreferences(userId, storage);
  if (!storage) return fallback;
  try {
    const raw = storage.getItem(workspacePreferencesKey(userId));
    return raw === null ? fallback : normalizeWorkspacePreferences(JSON.parse(raw), fallback);
  } catch { return fallback; }
}

/** Explicit presentation changes only. Refuse to overwrite a future-version
 * envelope; do not touch legacy keys. */
export function saveWorkspacePreferences(userId: string, preferences: WorkspacePreferences, storage = browserStorage()): boolean {
  if (!storage) return false;
  try {
    const key = workspacePreferencesKey(userId);
    const previous = storage.getItem(key);
    if (previous !== null) {
      let parsed: unknown;
      try { parsed = JSON.parse(previous); } catch { parsed = undefined; }
      const version = record(parsed).version;
      if (typeof version === 'number' && version > 1) return false;
    }
    storage.setItem(key, JSON.stringify(normalizeWorkspacePreferences(preferences)));
    return true;
  } catch { return false; }
}
