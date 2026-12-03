# Institutional subscriptions — staged service model

**Free for authors and researchers. Sustainable through institutional services.**

The MIT-licensed Studio and personal authoring, research, bibliography, translation/review, personal layout, own document access, import/export and personal publishing remain free. Charges may apply to separately operated services and infrastructure, not document portability or scholarly participation. Authors and external reviewers must not buy a seat to participate in an institution's assigned workflow. Existing self-hosted rights are unchanged.

## Pilot catalogue (not a price offer)

| Plan | Hosted services (proposed scope) |
| --- | --- |
| Personal | Free personal work; no subscription required |
| Journal | Managed editorial workflow and assignment reporting |
| Publisher | Journal plus managed prepress and publisher workflows |
| Institutional | Publisher plus managed storage, SSO, administration and institutional API |
| Enterprise | Institutional scope in this pilot; negotiated capacity/support later |

Pricing, quotas, billing, tax treatment, service terms and support commitments require separate approval. No payments, quota consumption, automatic renewal or access denial for existing functionality are enabled by this increment.

## Security and provisioning

A personal workspace preference is presentation only. Existing institution affiliations can be self-declared; neither affiliation, ROR ID, email domain, a default institution nor a UI role grants a subscription. An active account, active institution, explicit service grant tied to the existing membership ID, and a valid trial/active subscription are necessary. Validity is UTC start-inclusive/end-exclusive. Removal of the membership deletes the service grant; recreating an affiliation cannot restore it. Revocation, expiry and suspension remove eligibility. Institutional service eligibility is never a manuscript/content permission. Existing resource authorization and per-task assignments remain mandatory; use the institution actually responsible for the resource, not a client-selected default. Do not use this eligibility result for author/reviewer participation until sponsor/resource authorization is separately implemented.

Central OWNER operators may manually provision a plan and explicit membership grants through authenticated central-admin endpoints. Institution administrators and scoped institution API credentials cannot grant themselves paid services. Subscription changes and audit events are written in one transaction.

- GET/PUT `/api/central-admin/institutions/:institutionId/subscription` (PUT: planCode, status, startsAt, endsAt; ISO timestamps)
- PUT `/api/central-admin/institutions/:institutionId/service-grants/:membershipId` (enabled boolean)
- GET `/api/subscriptions/me` (personal catalogue plus the caller's explicitly granted institutional service eligibility; no billing data)

Deploy the additive identity database migration before testing these new endpoints. No migration of old members into paid access. The catalogue is code-versioned; plan terms and capacity limits are not yet represented as mutable billing records. Service grant list is bounded to 1000 records in the pilot; pagination and administration UI remain follow-up tasks.

## Next increments

1. The institutional profiles tab now displays the free personal plan and explicitly granted institutional service eligibility in English, Hungarian and German. Central administration UI, grant approval/revocation and institution selection remain follow-up tasks; manual provisioning is currently API-only.
2. Resource-bound checks in selected managed service endpoints, shadow-mode diagnostics and security tests (cross-tenant, revoked grant, expiry, self-declared affiliations, assigned guests, failed database reads). No rollout of enforcement until explicit owner approval and migration acceptance.
3. Atomic usage accounting and limits, audit retention, export/offboarding and graceful read-only institutional access. Never limit access/export of own personal documents due to subscription expiry.
4. Billing accounts, payment provider, signed idempotent webhooks, invoices/tax, trial and cancellation rules; decide actual prices and legal terms before activation.
5. Public website and service terms describing the free personal promise and actual available institutional services. No false advertising of unimplemented hosted features.
