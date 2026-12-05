/** Ephemeral handoff metadata is scoped to an authenticated account and the
 * exact imported manuscript. This is a presentation/lifecycle guard, not a
 * server grant; actual assignment operations still require server validation. */
export interface WorkspaceHandoffScope {
  readonly userId: string;
  readonly manuscriptId: string;
}

export function matchesWorkspaceHandoffScope(
  scope: WorkspaceHandoffScope | null,
  userId: string | null | undefined,
  manuscriptId: string,
  hasOpenDocument: boolean,
): boolean {
  return Boolean(hasOpenDocument && scope && userId
    && scope.userId === userId && scope.manuscriptId === manuscriptId);
}
