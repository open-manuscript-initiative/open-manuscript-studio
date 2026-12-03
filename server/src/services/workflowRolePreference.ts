/** UI preferences are intentionally separate from authorization roles. */
export const workflowRolePreferences = ['general', 'author', 'editor', 'reviewer', 'translator', 'copyeditor', 'layout-editor', 'researcher', 'bibliographer', 'metadata-editor', 'publisher', 'prepress'] as const;
export type WorkflowRolePreference = typeof workflowRolePreferences[number];
