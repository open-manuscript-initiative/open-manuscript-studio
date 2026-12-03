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
- GET `/api/central-admin/institutions/:institutionId/service-members?q=…&after=…` (OWNER only; 50 records per page, nextCursor; exact institution scope). Inactive accounts/institutions cannot receive new enabled grants; revocation remains available. Self-declared affiliations are displayed for explicit verification, never automatically approved.
- GET `/api/subscriptions/me` (personal catalogue plus the caller's explicitly granted institutional service eligibility; no billing data)

Deploy the additive identity database migration before testing these new endpoints. No migration of old members into paid access. The catalogue is code-versioned; plan terms and capacity limits are not yet represented as mutable billing records. The legacy subscription response includes at most 1000 explicit grants. The administration UI uses the separate 50-row cursor-paginated member search, including members without grants.

## Next increments

1. The institutional profiles tab displays the free personal plan and approved service eligibility. Central OWNERs can now select an institution, manage plan and UTC validity, search its existing memberships and explicitly approve or revoke service grants in English, Hungarian and German. Account-bound in-app invitations are now supported; sponsor-bound resource authorization remains a follow-up task.
2. Resource-bound checks in selected managed service endpoints, shadow-mode diagnostics and security tests (cross-tenant, revoked grant, expiry, self-declared affiliations, assigned guests, failed database reads). No rollout of enforcement until explicit owner approval and migration acceptance.
3. Atomic usage accounting and limits, audit retention, export/offboarding and graceful read-only institutional access. Never limit access/export of own personal documents due to subscription expiry.
4. Billing accounts, payment provider, signed idempotent webhooks, invoices/tax, trial and cancellation rules; decide actual prices and legal terms before activation.
5. Public website and service terms describing the free personal promise and actual available institutional services. No false advertising of unimplemented hosted features.

## Central operator walkthrough

Open Account → Central administration, choose the institution, then Institutional subscription. A central OWNER (not a regular ADMIN) can save a plan and UTC start/end timestamps, including suspension or cancellation. The end instant is exclusive. No date or active paid plan is silently assigned to an institution with no subscription. The form requires an explicit confirmation; server validation and transactional audit remain authoritative. Search members by account name/email; verify their affiliation independently before approving the separate service grant. The list shows both the grant and the server-computed eligibility at retrieval time. Refresh to check changes or expiry. No billing, quota enforcement or restrictions to existing features are enabled by this interface.

## In-app membership invitations

A central OWNER can invite an existing active Studio account using its exact login email. The invitation is bound to the immutable account ID, expires after seven days, and is delivered only in the signed-in institutional profile (no email delivery, public link or transferable token). The recipient may accept or decline; the owner may revoke a pending invitation. Acceptance atomically creates a non-default MEMBER membership if missing; an existing role, affiliation and service grant are never changed. The central owner must separately verify and approve a service grant in the member list. Pending invitations cannot be redeemed by another account or after expiry/revocation/decision; serializable transactions and conditional state updates guard concurrent redemption. Institution and recipient must be active. A user who has not registered must create their free account first. No institutional admin delegation, email invitation or automatic paid-service activation is included.

Central endpoints: GET/POST /api/central-admin/institutions/:institutionId/service-invitations (POST email), DELETE /api/central-admin/institutions/:institutionId/service-invitations/:invitationId. Recipient endpoints: GET /api/subscriptions/invitations, POST /api/subscriptions/invitations/:invitationId/respond (decision accept/decline). Lists use 50-row cursor pagination. The existing expiry maintenance deletes expired invitations, including completed decisions, while audit events follow existing audit retention. Account or institution deletion cascades invitation rows. No target email or user ID is copied into invitation audit details. Apply the new identity migration before use. Account-bound invitations and service grants are independent of document authorization.

## One-time free trial

The pilot permits one free 30-day trial per existing verified institution record, only before its first subscription. A central OWNER explicitly chooses the plan and starts it through POST `/api/central-admin/institutions/:institutionId/trial` (body: planCode only). Start and exclusive end are server-generated UTC instants. A serializable transaction claims the institution's persistent trial marker, creates the trial subscription and audit event together. A concurrent claim or subscription creation cannot silently overwrite the trial. The generic subscription PUT rejects trial status; a trial cannot be extended or reactivated through that route. Operators may explicitly replace it with a separately approved active, suspended or cancelled subscription; this is manual provisioning, not a billing event. No automatic renewal, payment or card details. The trial marker remains when a plan or membership changes. Migration backfills currently stored trial subscriptions; historically overwritten trials cannot be reconstructed. Institution deletion/recreation or duplicate institution records require central operator identity verification; this is not yet a billing-customer deduplication system. Expiry ends eligibility, not personal document access; enforcement remains advisory. Duration is a proposed server policy of 30 days, not a published offer.

## First service-specific shadow checks (opt-in)

Set `OMI_INSTITUTION_SUBSCRIPTION_SHADOW=true` on a reviewed hosted API after applying the identity migrations, and restart the API. Default is false; there is deliberately no enforcement setting. Only successful, already-authorized member-list and member-role-change requests in the signed-in institutional administration and scoped institution Admin API receive the advisory response header `X-OMI-Subscription-Observation: eligible | not-eligible | unavailable`. Context discovery, central provisioning, personal profile management, local/self-hosted work, manuscript access, contributor assignments, OJS/OMP, research and print/export endpoints are untouched. No new data collection or per-request persistent audit records are introduced. A fresh scoped lookup checks the authenticated membership/user or verified credential ID and its institution (not default affiliation or an institution supplied for billing by the client), account/institution status, role or required credential scope, grant for humans, and plan/validity. Machine credentials use their institution's plan without a fictitious personal grant. Missing or inaccessible data cannot produce an eligible observation; lookup failures are reported as unavailable. The original authorization, mutation and response status are unchanged. Header is non-cacheable and contains only a coarse decision, no institution or personal identifiers, plan details or token. It is an operator diagnostic, not an authorization receipt, and may reflect a changed state after the original operation. Do not treat it as enforcement. Sponsor-bound manuscript/assignment authorization, managed prepress and other managed-resource checks still require a separately defined resource ownership model and acceptance tests. No access restriction, pricing or payment activation is introduced.
