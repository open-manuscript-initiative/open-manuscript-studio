-- Additive migration: legacy packages and collaboration snapshots are untouched.
CREATE TABLE "collaborative_publication_baselines" (
    "document_id" VARCHAR(128) NOT NULL,
    "schema_version" VARCHAR(64) NOT NULL,
    "revision_id" VARCHAR(256) NOT NULL,
    "baseline_bytes" BYTEA NOT NULL,
    "baseline_digest" VARCHAR(64) NOT NULL,
    "study_roots" TEXT[] NOT NULL,
    "state" BYTEA NOT NULL,
    "state_version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "collaborative_publication_baselines_pkey" PRIMARY KEY ("document_id"),
    CONSTRAINT "publication_baseline_digest_check" CHECK ("baseline_digest" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "publication_baseline_version_check" CHECK ("state_version" >= 0),
    CONSTRAINT "publication_baseline_bytes_check" CHECK (octet_length("baseline_bytes") BETWEEN 1 AND 8388608 AND octet_length("state") BETWEEN 1 AND 8388608),
    CONSTRAINT "publication_baseline_roots_check" CHECK (cardinality("study_roots") > 0),
    CONSTRAINT "publication_baseline_document_fkey" FOREIGN KEY ("document_id") REFERENCES "collaborative_documents"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
