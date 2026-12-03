CREATE TABLE "institution_billing_profiles" (
  "institution_id" UUID PRIMARY KEY REFERENCES "institutions"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "legal_name" VARCHAR(300) NOT NULL,
  "billing_email" VARCHAR(320) NOT NULL,
  "country_code" VARCHAR(2) NOT NULL CHECK ("country_code" ~ '^[A-Z]{2}$'),
  "postal_code" VARCHAR(32) NOT NULL,
  "city" VARCHAR(150) NOT NULL,
  "address_line" VARCHAR(300) NOT NULL,
  "tax_identifier" VARCHAR(100),
  "updated_at" TIMESTAMPTZ(6) NOT NULL
);
CREATE TABLE "institution_billing_drafts" (
  "id" UUID PRIMARY KEY,
  "institution_id" UUID NOT NULL REFERENCES "institutions"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "plan_code" VARCHAR(32) NOT NULL CHECK ("plan_code" IN ('journal','publisher','institutional')),
  "billing_interval" VARCHAR(16) NOT NULL CHECK ("billing_interval" IN ('monthly','yearly')),
  "period_start" VARCHAR(10) NOT NULL,
  "period_end" VARCHAR(10) NOT NULL,
  "currency" VARCHAR(3) NOT NULL CHECK ("currency" = 'EUR'),
  "amount_minor" INTEGER NOT NULL CHECK ("amount_minor" >= 0),
  "catalogue_version" VARCHAR(32) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK ("period_start"::date < "period_end"::date)
);
CREATE UNIQUE INDEX "institution_billing_drafts_scope_key" ON "institution_billing_drafts"("institution_id","plan_code","billing_interval","period_start","catalogue_version");
CREATE INDEX "institution_billing_drafts_institution_id_created_at_idx" ON "institution_billing_drafts"("institution_id","created_at");
