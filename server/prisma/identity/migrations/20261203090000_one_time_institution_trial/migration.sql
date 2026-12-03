ALTER TABLE "institutions" ADD COLUMN "trial_started_at" TIMESTAMPTZ(6), ADD COLUMN "trial_ends_at" TIMESTAMPTZ(6);
UPDATE "institutions" i SET "trial_started_at" = s."starts_at", "trial_ends_at" = s."ends_at"
FROM "institution_subscriptions" s WHERE s."institution_id" = i."id" AND s."status" = 'trial';
ALTER TABLE "institutions" ADD CONSTRAINT "institutions_trial_window_check" CHECK (
  ("trial_started_at" IS NULL AND "trial_ends_at" IS NULL) OR
  ("trial_started_at" IS NOT NULL AND "trial_ends_at" IS NOT NULL AND "trial_started_at" < "trial_ends_at")
);
