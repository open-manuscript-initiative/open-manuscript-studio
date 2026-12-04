/**
 * DTP-01: presentation-only workspace state. Never store these preferences
 * in OmiManuscript, publication templates or publication export settings.
 */
export const publicationPanelIds = [
  'styles', 'paragraphStyles', 'tableStyles', 'pageStyles', 'page', 'margins',
  'typography', 'proofing', 'export', 'thumbnails', 'units', 'view', 'resources',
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
