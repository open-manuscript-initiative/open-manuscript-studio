-- Optional evidence is append-only in the API. Existing signatures are unchanged.
ALTER TABLE publication_signature_evidence
  ADD COLUMN archive_chain JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN qualified_cades TEXT,
  ADD CONSTRAINT publication_archive_chain_array CHECK (jsonb_typeof(archive_chain) = 'array');
