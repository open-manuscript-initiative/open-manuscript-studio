-- Additive pilot tables: no existing account or affiliation is granted paid services.
CREATE TABLE "institution_subscriptions" (
  "institution_id" UUID PRIMARY KEY REFERENCES "institutions"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "plan_code" VARCHAR(32) NOT NULL CHECK ("plan_code" IN ('journal','publisher','institutional','enterprise')),
  "status" VARCHAR(32) NOT NULL CHECK ("status" IN ('trial','active','suspended','cancelled')),
  "starts_at" TIMESTAMPTZ(6) NOT NULL,
  "ends_at" TIMESTAMPTZ(6) NOT NULL,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CHECK ("starts_at" < "ends_at")
);
CREATE TABLE "institution_service_grants" (
  "membership_id" UUID PRIMARY KEY REFERENCES "institution_memberships"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "updated_at" TIMESTAMPTZ(6) NOT NULL
);
