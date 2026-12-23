# ADR-039 — Who may send a PDF job and what its receipt proves

2026-12-14 · Proposed for Studio 1.0 review · External providers: experimental

## Decision

Keep preview, the paired workstation and the isolated shared worker distinct.
A separate, one-time export can send reviewed **non-confidential** HTML directly
to an HTTPS provider. It is never a fallback for another processor. A probe
gets a fixed sample only. No provider owns manuscript edits or publication.
Do not enable these profiles for confidential work: a user declaration cannot
replace an assignment-scoped server grant. The application cannot infer all
confidentiality restrictions from arbitrary local files.

| Profile | Who decides | Revocation and failure |
| --- | --- | --- |
| Paired workstation | Pairing binds the selected loopback process. Require job and byte checks once `render-pdf/1` is negotiated. | Re-pair to change identity. Never downgrade after negotiation. |
| Institutional web | Studio checks the active member and exact approved input together before signing a short-lived Ed25519 permit. The provider verifies the binding and client proof. | Removing the binding and restarting stops new grants, not outstanding permits. Native institutional mode simulates offline only. |
| Personal web / native | Explicit deployment opt-in and active account are necessary. Client reviews the snapshot, origin, environment and per-job limits. The independent provider verifies HMAC possession. | Disable Studio eligibility and revoke the separate key at the provider. Neither step recalls bytes. No automatic retry or fallback. |

The [v1 contract](../api/publication-compute-v1.openapi.json) covers eligibility,
destination and permit only. Do not relay the manuscript, provider key or result
through Studio. A personal account check is not a general ExecutionGrant. Making
Studio hold every provider key would expand its trust boundary. Keep a personal
key ephemeral; never persist it with manuscript or configuration data.

## Evidence and rollback

Recheck session and selection before admission. Treat an uncertain submission
as unresolved; inspect the original job, never silently submit another. Report
unacknowledged cleanup. A volatile ledger cannot guarantee durable exactly-once
execution. Verify provider isolation, retention, cost and region separately.
Require independent interoperability, revocation/restart and device evidence
before promotion. Disable external access per the [personal](personal-pdf-export.md)
and [institutional](institutional-pdf-export.md) guides without changing local export.

As of 2026-12-21, [OMI-SPEC-311 Draft 0.1.0](https://openmanuscript.org/docs/specifications/open-compute-interface/)
defines 39 requirement groups. This replaces the earlier Reserved / Exploratory
lifecycle; the provider implementation remains experimental. Preserve the
authority, direct-payload and no-fallback decisions above. The negotiated paired-workstation receiver now checks the strict closed
canonical request, UTF-8, and duplicate members before execution (REQ-OCI-032–033).
The Studio remote discovery, receipt and coordination readers now tokenize
bounded flat scalar records before constructing an object, rejecting duplicate
decoded names, invalid UTF-8/BOM and nonintegral/unsafe numbers. Keep provider
launchers, environment-specific records and independent interoperability as
separate evidence scopes. Require exact-profile
and scoped evidence for authorization, replay, ownership, deadlines, artifact
verification, cleanup, six resource ceilings and isolation before promotion.
The [reference HTTPS/Unix-socket run](https://github.com/open-manuscript-initiative/omi/actions/runs/50692343308)
demonstrates bounded bursts for the three synthetic profiles; it does not
establish independent interoperability, production multi-tenancy, sustained
capacity or physical erasure. ADR-043 local scientific execution remains
outside these delegated PDF profiles. SPEC-230 and SPEC-240 Draft 0.4.0
checks are supplemental to E02. Scope article XML and ordered image digests
to the exact destination and build; preserve partial outcomes. Check visible
DOI text and link targets independently on the exact PDF and slices. No job
receipt proves fidelity, PDF/X, publication approval or public harvesting.
Revisit on new operations, confidential scope, durable recovery or gate promotion.
