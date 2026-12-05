# UWS-20F/5a — Canonical formatting projection preflight

Stages changed studies using the existing continuous manuscript projection. Requires exact canonical pre-edit document equality, stable top-level node types and structural IDs, unchanged text and section/block order, and rejects generated IDs. Preserves untouched section references. Three regression tests. This is a conservative pure preflight, not a production commit; nested semantic invariants, live editor reconciliation, persistence and grouped native history still require a verified adapter. No UI mutation enabled. CI pending.
