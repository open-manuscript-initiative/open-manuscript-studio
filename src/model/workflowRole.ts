/** A presentation preference, never a permission or institutional role. */
export const workflowRoles = ['general', 'author', 'editor', 'reviewer', 'translator', 'copyeditor', 'layout-editor', 'researcher', 'bibliographer', 'metadata-editor', 'publisher', 'prepress'] as const;
export type WorkflowRole = typeof workflowRoles[number];
export type WorkflowTask = 'document' | 'manuscript' | 'contributors' | 'translations' | 'notes' | 'references' | 'history' | 'validation' | 'editorial-workflow' | 'assignments' | 'signatures' | 'publication-editor' | 'publication' | 'tools' | 'settings' | 'lists' | 'modules' | 'agents' | 'integrations';

export interface ExternalWorkflowContext {
  manuscriptId: string;
  source: 'ojs' | 'omp';
  role: 'author' | 'editor' | 'reviewer';
}

export function normalizeWorkflowRole(value: unknown): WorkflowRole {
  return workflowRoles.includes(value as WorkflowRole) ? value as WorkflowRole : 'general';
}

/** Call only after receiving a server-verified handoff, not URL/local-storage claims. */
export function workflowContextFromHandoff(
  manuscriptId: string,
  source: ExternalWorkflowContext['source'],
  actorMode: unknown,
): ExternalWorkflowContext | null {
  const role = actorMode === 'review' ? 'reviewer'
    : actorMode === 'author' || actorMode === 'editor' ? actorMode : null;
  return role ? { manuscriptId, source, role } : null;
}

export function resolveWorkflowRole(
  preferredRole: unknown,
  context: ExternalWorkflowContext | null | undefined,
  manuscriptId: string,
): { role: WorkflowRole; source: 'profile' | 'ojs' | 'omp' } {
  return context?.manuscriptId === manuscriptId
    ? { role: context.role, source: context.source }
    : { role: normalizeWorkflowRole(preferredRole), source: 'profile' };
}

const roleTasks: Record<Exclude<WorkflowRole, 'general'>, readonly WorkflowTask[]> = {
  author: ['document', 'manuscript', 'contributors', 'notes', 'references', 'history', 'signatures', 'editorial-workflow', 'assignments'],
  editor: ['document', 'manuscript', 'contributors', 'editorial-workflow', 'assignments', 'validation', 'publication', 'history'],
  reviewer: ['document', 'notes', 'references', 'editorial-workflow', 'history'],
  translator: ['document', 'translations', 'notes', 'references', 'history'],
  copyeditor: ['document', 'manuscript', 'notes', 'references', 'history', 'validation', 'editorial-workflow'],
  'layout-editor': ['document', 'publication-editor', 'publication', 'validation', 'history'],
  researcher: ['document', 'manuscript', 'notes', 'references', 'lists', 'modules', 'agents', 'integrations', 'history', 'validation'],
  bibliographer: ['document', 'manuscript', 'notes', 'references', 'lists', 'modules', 'integrations', 'validation', 'history'],
  'metadata-editor': ['document', 'manuscript', 'contributors', 'references', 'lists', 'validation', 'publication', 'integrations', 'history'],
  publisher: ['document', 'manuscript', 'contributors', 'editorial-workflow', 'assignments', 'publication-editor', 'publication', 'validation', 'signatures', 'integrations', 'history'],
  prepress: ['document', 'publication-editor', 'publication', 'validation', 'history'],
};

export function isWorkflowTaskVisible(role: WorkflowRole, task: WorkflowTask, showAll = false): boolean {
  if (showAll || role === 'general' || task === 'settings' || task === 'tools') return true;
  // Preserve the existing supplementary navigation of the original presets.
  // The new specialist presets opt into individual supplementary tools.
  if (['author', 'editor', 'reviewer', 'translator', 'copyeditor', 'layout-editor'].includes(role)
      && ['lists', 'modules', 'agents', 'integrations'].includes(task)) return true;
  return roleTasks[role].includes(task);
}

/** A verified external handoff is document/account scoped, not a global menu grant. */
export interface ExternalWorkspaceScope {
  userId: string;
  manuscriptId: string;
}

export function matchesExternalWorkspaceScope(
  scope: ExternalWorkspaceScope | null | undefined,
  userId: string | null | undefined,
  manuscriptId: string,
  hasOpenDocument: boolean,
): boolean {
  return Boolean(hasOpenDocument && userId && scope && scope.userId === userId && scope.manuscriptId === manuscriptId);
}
