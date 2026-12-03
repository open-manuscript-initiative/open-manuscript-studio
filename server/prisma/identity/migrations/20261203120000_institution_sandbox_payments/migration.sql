CREATE TABLE "institution_sandbox_payments" (
  "id" UUID PRIMARY KEY,
  "draft_id" UUID NOT NULL UNIQUE REFERENCES "institution_billing_drafts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "status" VARCHAR(16) NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending','succeeded','failed','cancelled','refunded')),
  "amount_minor" INTEGER NOT NULL CHECK ("amount_minor" >= 0),
  "currency" VARCHAR(3) NOT NULL CHECK ("currency" = 'EUR'),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL
);
CREATE TABLE "institution_sandbox_payment_events" (
  "id" VARCHAR(100) PRIMARY KEY,
  "payment_id" UUID NOT NULL REFERENCES "institution_sandbox_payments"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "outcome" VARCHAR(16) NOT NULL CHECK ("outcome" IN ('succeeded','failed','cancelled','refunded')),
  "fingerprint" VARCHAR(64) NOT NULL CHECK ("fingerprint" ~ '^[0-9a-f]{64}$'),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "institution_sandbox_payment_events_payment_id_created_at_idx" ON "institution_sandbox_payment_events"("payment_id","created_at");
