CREATE TABLE "institution_renewal_requests" (
  "institution_id" UUID PRIMARY KEY REFERENCES "institutions"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "id" UUID NOT NULL UNIQUE,
  "plan_code" VARCHAR(32) NOT NULL CHECK ("plan_code" IN ('journal','publisher','institutional','enterprise')),
  "billing_interval" VARCHAR(16) NOT NULL CHECK ("billing_interval" IN ('monthly','yearly')),
  "subscription_ends_at" TIMESTAMPTZ(6) NOT NULL,
  "status" VARCHAR(16) NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending','handled','declined')),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL
);
