-- Extend presentation preferences only. Existing values remain valid.
ALTER TABLE "users"
  DROP CONSTRAINT "users_workflow_role_preference_check",
  ADD CONSTRAINT "users_workflow_role_preference_check"
    CHECK ("workflow_role" IN ('general', 'author', 'editor', 'reviewer', 'translator', 'copyeditor', 'layout-editor', 'researcher', 'bibliographer', 'metadata-editor', 'publisher', 'prepress'));
