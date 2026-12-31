-- Consent and operational state belong to this installation, not the file.
ALTER TABLE publication_signature_evidence
  ADD COLUMN auto_renew BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN renew_next_at TIMESTAMPTZ(6),
  ADD COLUMN renew_expires_at TIMESTAMPTZ(6),
  ADD COLUMN renewed_auto_at TIMESTAMPTZ(6),
  ADD COLUMN renew_issue VARCHAR(24),
  ADD COLUMN renew_failures INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN renew_lease UUID,
  ADD COLUMN renew_lease_until TIMESTAMPTZ(6),
  ADD CONSTRAINT archive_renew_consent CHECK (auto_renew OR renew_next_at IS NULL),
  ADD CONSTRAINT archive_renew_lease CHECK ((renew_lease IS NULL) = (renew_lease_until IS NULL));

CREATE INDEX publication_archive_renew_due ON publication_signature_evidence (renew_next_at, id)
  WHERE auto_renew AND renew_next_at IS NOT NULL;
