CREATE TABLE "institution_service_invitations" (
  "id" UUID PRIMARY KEY,
  "institution_id" UUID NOT NULL REFERENCES "institutions"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "user_id" UUID NOT NULL REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "status" VARCHAR(16) NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending','accepted','declined','revoked')),
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CHECK ("expires_at" > "created_at")
);
CREATE INDEX "institution_service_invitations_institution_id_status_id_idx" ON "institution_service_invitations"("institution_id","status","id");
CREATE INDEX "institution_service_invitations_user_id_status_id_idx" ON "institution_service_invitations"("user_id","status","id");
CREATE INDEX "institution_service_invitations_expires_at_idx" ON "institution_service_invitations"("expires_at");
