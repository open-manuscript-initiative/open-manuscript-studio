import type { WorkspacePanelId } from './registry';

export type ProofreadingTab = 'overview' | 'changes' | 'comments' | 'language' | 'history' | 'validation';
export const proofreadingPanelIds = ['proofing', 'comments', 'language-checking', 'history', 'validation'] as const;
export type ProofreadingPanelId = typeof proofreadingPanelIds[number];
export interface ProofreadingWorkspaceOptions {
  history: boolean;
  validation: boolean;
  panelOrder?: readonly WorkspacePanelId[];
  visiblePanels?: readonly WorkspacePanelId[];
}
const tabsByPanel: Record<ProofreadingPanelId, Exclude<ProofreadingTab, 'overview'>> = {
  proofing: 'changes', comments: 'comments', 'language-checking': 'language', history: 'history', validation: 'validation',
};

/** Presentation preferences may hide/reorder, but never make an unavailable
 * tool available. Overview remains a recovery entry even if all are hidden. */
export function proofreadingTabs(options: ProofreadingWorkspaceOptions): ProofreadingTab[] {
  const allowed = proofreadingPanelIds.filter(id => id === 'history' ? options.history : id === 'validation' ? options.validation : true);
  const ordered = [...new Set([...(options.panelOrder ?? []), ...proofreadingPanelIds])];
  return ['overview', ...ordered.filter((id): id is ProofreadingPanelId => allowed.includes(id as ProofreadingPanelId)
    && (options.visiblePanels === undefined || options.visiblePanels.includes(id))).map(id => tabsByPanel[id])];
}
export function resolveProofreadingTab(requested: ProofreadingTab, options?: ProofreadingWorkspaceOptions): ProofreadingTab {
  return options && proofreadingTabs(options).includes(requested) ? requested : 'overview';
}
