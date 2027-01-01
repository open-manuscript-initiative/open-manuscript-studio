-- Local consent and pending request bytes never travel in manuscript files.
ALTER TABLE publication_signature_evidence
  ADD COLUMN publication_target JSONB,
  ADD COLUMN publication_check_at TIMESTAMPTZ(6),
  ADD COLUMN publication_receipt JSONB,
  ADD COLUMN institutional_renewal BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN external_query TEXT,
  ADD CONSTRAINT institutional_consent CHECK (NOT institutional_renewal OR auto_renew),
  ADD CONSTRAINT published_renewal CHECK (publication_receipt IS NULL OR NOT auto_renew OR institutional_renewal);

CREATE INDEX publication_signature_check_due ON publication_signature_evidence (publication_check_at, id)
  WHERE publication_check_at IS NOT NULL AND publication_receipt IS NULL;
