CREATE TABLE "institution_monthly_service_usage" (
  "institution_id" UUID NOT NULL REFERENCES "institutions"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "month" VARCHAR(7) NOT NULL CHECK ("month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  "metric" VARCHAR(40) NOT NULL CHECK ("metric" IN ('institutional-administration','institutional-api')),
  "eligible_count" BIGINT NOT NULL DEFAULT 0 CHECK ("eligible_count" >= 0),
  "ineligible_count" BIGINT NOT NULL DEFAULT 0 CHECK ("ineligible_count" >= 0),
  "unavailable_count" BIGINT NOT NULL DEFAULT 0 CHECK ("unavailable_count" >= 0),
  "advisory_limit" INTEGER CHECK ("advisory_limit" BETWEEN 0 AND 1000000000),
  PRIMARY KEY ("institution_id","month","metric")
);
