# Reviewed workspace and subscription migration rollout

2026-12-03. Production run 4614 (main e591521f06a0e8383d8113cae247d24954e643c6) passed Build, collaboration and the real PostgreSQL gate, but stopped before runtime replacement at the migration allowlist. The checkout returned to d3aeddbb. Do not retry the old run or bypass the gate with manual Prisma commands.

## Exact SQL review

| Identity migration | Git blob |
|---|---|
| 20261203060000_expand_workflow_role_preference | `c467057288f4165f9aa4a4305c00b3a44d855e3b` |
| 20261203070000_institution_service_subscriptions | `86de775ef24f89fc1778325559e310adc2abdbf9` |
| 20261203080000_institution_service_invitations | `a52ce9444903b6794b896fda83410aa8ca89ec6d` |
| 20261203090000_one_time_institution_trial | `4da77704b21616eee9b413bad2f563f8bdf35d33` |
| 20261203100000_institution_monthly_service_usage | `2e3d79542044c017dc3bd34bec48ce2031156a7a` |
| 20261203110000_institution_billing_drafts | `6b001bbc600d9238b7a665c0ae1afea3240d2af0` |
| 20261203120000_institution_sandbox_payments | `a11d75fbcb0ea3ee02866630045248d9a515d772` |
| 20261203130000_institution_renewal_requests | `92c678b84552caff3d728d17f442f580f07b4a4f` |
| 20261203140000_institution_expiry_notices | `ecc5415b161ecda4ca6a6f072894e11141d792b3` |

The role migration replaces a CHECK constraint with a superset of existing values; no user rows are changed. The subscription migrations create new tables, foreign keys and indexes, add nullable trial markers and a default-false email preference. The only UPDATE backfills trial dates from the newly introduced subscription table. No existing membership receives a service grant, no live payments or notices are activated. Cascades apply when a parent is subsequently deleted; migration itself deletes no records. Locks on existing Identity tables and constraint validation may affect concurrent traffic; schedule during a maintenance window. The previous binary can retain the additive schema on rollback, but new workspace preferences may not be recognized by older clients. Do not remove columns or revert constraints over new user activity.

## Protected rollout

Merge this narrowly scoped corrective PR only after CI passes. The existing deploy preflight checks both migration histories, exact SQL bytes, mandatory private Studio and Identity custom-format dumps, archive verification and runtime snapshot before Prisma deploy. Unknown pending migrations, changed SQL and failed backups remain blocked. Review the backup manifest and verify the off-host recovery plan; archive validation does not prove a full restore. Confirm both Prisma deploy commands and API health succeed. No automated database restoration or migration waiver is added. The new pilot remains advisory and the email and sandbox switches default off. Separate central-host-only administrative restriction, privacy review and production acceptance remain follow-up work. Do not treat this rollout as approval of live billing.

Tests exercise all nine pinned migrations, including pending status after manual checkout, altered SQL rejection and backup failure using synthetic fixtures. The existing real PostgreSQL gate covers the eight subscription migrations. The preflight tests do not connect to production databases.
