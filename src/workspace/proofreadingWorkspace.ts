export type ProofreadingTab = 'overview' | 'changes' | 'comments' | 'language' | 'history' | 'validation';
export interface ProofreadingWorkspaceOptions {
  history: boolean;
  validation: boolean;
}

/** Presentation availability follows existing workflow navigation. This is
 * not authorization, nor a request to enable external language checking. */
export function proofreadingTabs(options: ProofreadingWorkspaceOptions): ProofreadingTab[] {
  return ['overview', 'changes', 'comments', 'language',
    ...(options.history ? ['history' as const] : []),
    ...(options.validation ? ['validation' as const] : [])];
}

export function resolveProofreadingTab(requested: ProofreadingTab, options?: ProofreadingWorkspaceOptions): ProofreadingTab {
  return options && proofreadingTabs(options).includes(requested) ? requested : 'overview';
}
