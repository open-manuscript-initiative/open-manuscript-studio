ALTER TABLE signature_issuer_keys
  ADD COLUMN pq_public_key TEXT,
  ADD COLUMN encrypted_pq_seed TEXT,
  ADD COLUMN retired_at TIMESTAMPTZ(6),
  ADD COLUMN revoked_at TIMESTAMPTZ(6);

-- Keep the old public keys for verification. A fresh key pair is provisioned
-- under a transaction lock when this installation first needs to sign.
UPDATE signature_issuer_keys SET active = FALSE, retired_at = CURRENT_TIMESTAMP;
CREATE UNIQUE INDEX signature_one_active_issuer ON signature_issuer_keys(issuer) WHERE active;

ALTER TABLE author_signing_credentials
  ADD COLUMN pq_public_key TEXT,
  ADD COLUMN retired_at TIMESTAMPTZ(6),
  ADD COLUMN revoked_at TIMESTAMPTZ(6);

ALTER TABLE publication_signature_evidence
  ADD COLUMN pq_signature TEXT,
  ADD COLUMN timestamp_response TEXT;
