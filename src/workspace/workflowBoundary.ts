/** Ephemeral handoff metadata is scoped to an authenticated account and the
 * exact imported manuscript. This is a presentation/lifecycle guard, not a
 * server grant; actual assignment operations still require server validation. */
export interface WorkspaceHandoffScope {
  readonly userId: string;
  readonly manuscriptId: string;
  readonly tabId: string;
}

export function matchesWorkspaceHandoffScope(
  scope: WorkspaceHandoffScope | null,
  userId: string | null | undefined,
  manuscriptId: string,
  tabId: string,
  hasOpenDocument: boolean,
): boolean {
  return Boolean(hasOpenDocument && scope && userId
    && tabId && scope.tabId === tabId && scope.userId === userId && scope.manuscriptId === manuscriptId);
}
