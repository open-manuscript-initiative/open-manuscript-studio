ALTER TABLE "institution_memberships" ADD COLUMN "expiry_email_enabled" BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE "institution_expiry_notices" (
 "membership_id" UUID NOT NULL REFERENCES "institution_memberships"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "subscription_ends_at" TIMESTAMPTZ(6) NOT NULL,
 "stage" VARCHAR(16) NOT NULL CHECK ("stage" IN ('expiring','expired')),
 "status" VARCHAR(16) NOT NULL DEFAULT 'claimed' CHECK ("status" IN ('claimed','accepted','uncertain')),
 "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY ("membership_id","subscription_ends_at","stage")
);
CREATE INDEX "institution_expiry_notices_created_at_idx" ON "institution_expiry_notices"("created_at");
