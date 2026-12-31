# Privacy configuration and legal operations

Prepared 7 November 2026. Applies to the Studio web/API/native clients and each
independently operated server. This implementation is not a legal certification.
No production settings, notices, mailboxes, retention jobs or firewall rules are
changed by merging the source. Missing operator facts remain required work.

## Official Studio contact change (16 November 2026)

The official **project contact** for the Open Manuscript Initiative is
**contact@openmanuscript.org**. Personal Gmail addresses must not appear
as OMI's publicly advertised project/privacy enquiry address.

The official Studio's public **controller contact** comes from an
**operator-managed file on the server**, not a repository constant. To make the
same change in the live data-protection notice, the authorized operator must
edit the deployed file referenced by `OMI_PRIVACY_CONFIG_PATH` (normally
`/etc/omi/privacy-notice.json`), set `controller.email` to
`contact@openmanuscript.org`, preserve the controller's correct legal identity,
validate using `npm run privacy:check` from `server`, reload the API by the
normal procedure and verify the public `/api/v1/privacy` endpoint and
`/?privacy=1`. Test mailbox delivery and handling before publishing this as
a monitored channel. **Changing GitHub source documentation does not edit the
live operator-owned file.**

Only apply this address to the central OMI-operated service. Independently
hosted institutional servers retain their own data controller and contact.
The outbound transactional sender `MAIL_FROM` (currently exemplified as
`no-reply@openmanuscript.org`) is a separate operational setting and should
not be switched just to change the public privacy contact. Search public
footer, contact pages and published policy copies for former personal
webmail addresses; do not rewrite historic correspondence or unowned systems.

## 1. Publish the selected server's controller information

1. Copy `deployment/privacy/privacy-notice.example.json` outside the checkout,
   for example `/etc/omi/privacy-notice.json`. Keep it operator-owned and readable
   by the API service. All fields are **public**; never put credentials, private
   evidence, unpublished manuscripts or internal connection strings in this file.
2. Complete the controller's legal name, postal address and monitored privacy
   email. Add `dpoEmail` only if a DPO is actually appointed. Identify the competent
   supervisory authority and its public HTTPS URL. Do not infer the controller
   from the domain name, project maintainer or hosting provider.
3. Set `noticeUrl` to the installation's complete, accessible HTTPS notice.
   Add one `processing` entry per actual purpose: account/authentication,
   collaborative/review/publishing work, security logs, optional integrations,
   and communications where applicable. Each needs data categories, a specific
   legal basis, retention criteria, recipients, and applicable international
   transfer mechanisms or an explicit statement that there is no such transfer.
   For legitimate interests identify the actual interest and balancing assessment;
   for consent explain withdrawal. Do not use consent as a blanket account basis.
4. Complete rights and complaint instructions, direct/indirect data sources,
   mandatory/optional fields and consequences of not supplying them, any automated
   decisions/profiling, cookies/device storage, backups and retained shared data.
   Mention access, rectification, erasure, restriction, objection, applicable
   portability and withdrawal where relevant. Cover Art.14 indirect collection
   separately where invitations/co-authors or third-party metadata make it relevant.
5. Publish understandable notice text in the languages of the actual users.
   UI labels support English, Hungarian and German; configured legal text retains
   its declared language. The UI does not silently machine-translate legal facts.
6. Only after factual review set `operatorReviewed: true`, and configure
   `OMI_PRIVACY_CONFIG_PATH=/etc/omi/privacy-notice.json` in the API environment.
   From `server`, run `npm run privacy:check` before restarting through the normal
   deployment procedure. The checker validates shape, **not legal compliance**.
7. Verify `/api/v1/privacy`, `/?privacy=1`, registration, sign-in and Account on web
   and the selected native server. Invalid configured files fail startup with a
   generic error. An absent file explicitly displays missing information; it does
   not manufacture a controller or claim compliance. Existing login is preserved.
   **Do not open public registration until the actual notice is complete.**

The example deliberately fails validation. No person, address, legal basis,
external recipient, DPO, authority, retention duration or operator approval has
been invented. Text is rendered as text, not authored HTML; public URLs must be
HTTPS without embedded credentials. Notices are not fetched by the server.

### Check a replacement file before switching

Keep the candidate outside the web root and separate from the running file.
Run the following command from `server` with the actual candidate path.

```sh
OMI_PRIVACY_CONFIG_PATH=/absolute/path/to/new-notice.json npm run privacy:check
```

In addition to schema validation, this command rejects known bracketed
editorial notes such as `[TODO]`, `[ELLENŐRIZENDŐ]` and `[DÖNTÉS SZÜKSÉGES]`.
Resolve the outstanding questions and review the resulting text. The check is
a limited preflight. It cannot certify the legal content, edit the live file
or change the API startup policy.

Keep a rollback copy, preserve permissions and compare the entire
`/api/v1/privacy` response's `notice` object to the approved file after a
controlled restart. The standalone page uses the supplied language for its
headings when supported and omits the link to the same notice route. Other
full-notice links and the embedded link remain available.

## 2. Receive and fulfil data-subject requests

The Account privacy section and the public notice provide a `mailto:` link to the
configured controller. It opens the user's mail application; it does not create
a tracked case or send a message by itself. The operator must monitor that
mailbox and offer an accessible alternative for people unable to sign in.

Keep a **restricted** case register outside public Git/CI with: case ID, received
at, request type/scope, verified identity, original one-calendar-month deadline,
assigned owner, system inventory, third-party-rights review, decision, response
at and final deletion date. Do not ask for an identity document by default.
Use proportionate identity verification and avoid collecting unnecessary proof.

Respond without undue delay, normally within one calendar month. Calculate the
calendar deadline (not a fixed 30-day timer). Where legally justified by complexity
or number of requests, inform the person within the original month of an extension
of up to two additional months and its reasons. Refusals need reasons and complaint
and judicial-remedy information. Withdrawal of consent must be as easy as giving it.

`GET /api/v1/account/data` returns only the authenticated user's explicitly selected
profile, additional email addresses, linked sign-in metadata, memberships, session
metadata and passkey labels. It returns no password hash, token, key or identity
provider raw profile. The download is private/no-store and rate-limited. Sections
over 1,000 rows are explicitly marked incomplete. This **account overview is not
a complete Art.15 response, complete Art.20 package or manuscript backup**.

For full access search both Identity and Studio stores, collaboration/review
history, submitted versions, service logs, support cases and relevant processors.
Review shared content to protect other people's rights and reviewer confidentiality;
provide a reasoned response rather than automatically exporting every shared record.
For portability check the consent/contract and automated-processing conditions,
then supply the applicable user-provided/observed data in a usable machine-readable
format. Use the normal manuscript exports where appropriate. Restriction and
objection need an actual processing decision; merely disabling login is insufficient.

## 3. Erasure, retained shared history and restoration

### Informed account deletion and purpose separation

The Account deletion panel must present an explicit EN/HU/DE review **before** the irreversible action: (1) live account and credential removal, (2) deletion of account-only server documents, personal reference records, module preferences and recognition job records, (3) possible retention of collaborative manuscripts, reviews, versions and comments, (4) third-party copies/backups and (5) a route for a separate privacy request. It requires both an acknowledgement checkbox and typed email confirmation. This acknowledgement does not create a lawful basis for continued processing or waive GDPR rights.

The Studio cleanup now strips denormalized sender names from collaboration messages and identifying IP/detail fields from the deleted actor's module audit records, while retaining the scholarly event type. Shared manuscript/package snapshots, editorial histories, ORCID/author metadata and exports are **not automatically anonymized** by this process. They require per-purpose assessment, minimization and documented retention decisions.

The Art.6(1)(f) legitimate-interest basis, where applicable, requires an actual documented balancing test; it does not automatically override the Art.17 right to erasure or the Art.21 right to object. Any research exception under Art.17(3)(d) applies only where its necessity threshold and Art.89 safeguards are met. A pseudonymized stable participant reference remains personal data if reasonably identifiable.


The existing self-service deletion removes live Identity data and credentials,
clears account integration records and pseudonymizes the Studio participant.
A stable participant ID or identifiable shared content can remain personal data.
**Pseudonymization is not anonymization**, and scholarly provenance alone is not
blanket permission for indefinite retention. Review the full record, lawful basis,
necessary scope and retention; assess research/publication exceptions individually.

The last-owner safety block must not indefinitely defeat an erasure request.
Offer a verified operator-assisted handover/alternative within the same request
process. Record and explain any lawful partial refusal. Review publication venues,
shared annotations, signatures, audit JSON, profile snapshots, object storage,
queues/caches and previous exports as well as the primary user table.

Keep a minimal, restricted erasure/restriction register for the approved backup
window. A restored backup must remain isolated until deletions/restrictions are
reapplied and obsolete sessions/credentials invalidated, before normal traffic or
external synchronization. Test this with synthetic accounts. The register itself
contains personal data and needs a purpose, access control and expiry.

The software cannot enforce a VPS backup rotation. Inventory all replicas,
snapshots and offsite/provider copies, set a justified maximum age, restrict access,
and test expiry plus recovery. Honour any previously published 30-day commitment;
do not silently extend it through this generic notice update. External OJS/OMP or
user-controlled cloud copies need the responsible destination's own procedure.

## 4. Retention and expiry cleanup

Maintain a restricted schedule for each store: purpose, legal basis, data owner,
retention trigger, maximum age/criteria, deletion/anonymization method, legal hold,
processor propagation and evidence of an executed job. Include access/auth logs,
review history, invitations, OAuth states, exports, support cases, audit events and
backups. No universal statutory log-retention period is assumed.

The Studio implements a **documented default technical audit schedule**, counted
from each record's creation (`created_at`):

| Database record | Default maximum age | Purpose |
| --- | --- | --- |
| `integration_audit_events` (DeepL/AI and integration operation digests) | **90 days** | Technical troubleshooting, abuse/incident investigation and external-operation traceability |
| `studio_module_audit_events` (module capability operations, possible IP/details) | **90 days** | Security and module operation diagnostics |
| `admin_audit_events` (central/institutional privilege and API actions) | **180 days** | Delayed investigation of privileged changes and misuse |
| `collaboration_audit_events` (access/invitation/role changes) | **180 days** | Investigation of collaboration access and privilege changes |

The 90/180-day values are **project defaults, not GDPR-prescribed periods**.
Before enablement, each controller must document purpose, legal basis, necessity,
access restrictions, any longer legal preservation duties and the rationale
for these limits. Do not assert that a pseudonymized or hashed log is anonymous.
The generic cleanup deliberately **does not** purge scholarly/editorial
submission events, review evidence, manuscripts, user-produced translation
variants or immutable publication provenance: each needs a separate retention
assessment. Exceptions such as legally necessary incident evidence require
documented, access-restricted preservation outside the ordinary purge; this
implementation does not provide an automatic per-record legal-hold switch.

From `server`, `npm run privacy:cleanup` is **dry-run by default** and reports
counts and cutoff dates for expired authentication records **and technical audit
events**; it contains no event IDs, email addresses, IP addresses or digests.
After reviewing the output, `npm run privacy:cleanup -- --apply` purges expired
authentication credentials and the technical audit classes above in bounded
batches. The job is safe to rerun; failures may leave partial progress. A
nonzero exit status with an audit backlog indicates more batches are needed.
It cannot alter the journal's scholarly records.

Apply the accompanying Prisma migration (created-at indexes) before activating
the task. Schedule only after an operator-approved dry-run, legal review,
backup/restore acceptance and access-control check. Sample daily systemd
service and timer templates are provided at
`deployment/systemd/omi-privacy-cleanup.service.example` and
`deployment/systemd/omi-privacy-cleanup.timer.example`. Replace the example
non-root service user, verify the database/environment and Node executable,
install both units under `/etc/systemd/system/`, run `systemctl daemon-reload`,
manually exercise the dry-run, then enable
`systemctl enable --now omi-privacy-cleanup.timer`. Verify execution with
`systemctl list-timers` and
`journalctl -u omi-privacy-cleanup.service --no-pager`.
**The GitHub PR does not install or activate these units on production.**
If an incident/legal claim requires a longer term, assess and preserve its
specific evidence lawfully before turning on the timer. An actual 7-day
systemd/Plesk rotation requires independent verification on each host, as
application DB retention is not controlled by either rotation setting.

### Verified central Studio activation (16 November 2026)

The operator supplied terminal evidence that the central
`studio.openmanuscript.org` installation ran
`omi-privacy-cleanup.service` successfully in destructive
`apply` mode at **2026-11-16 12:20:49 UTC**. No expired technical
audit records remained (`backlog: false`); expired authentication
records were processed. The `omi-privacy-cleanup.timer` was
confirmed **enabled** and **active**, with its next scheduled start
at **2026-11-17 03:24:13 UTC** (**04:24:13 CET**).

The operator evidence is recorded in
[Central Studio privacy retention activation](privacy-retention-production-activation-2026-11-16.md).
The screenshot's `LAST=-` means the **first unattended
timer-triggered run has not yet been observed**. Likewise,
a verified full database restore, backup/retention register and
live controller notice review are not established by these
screenshots. This status pertains only to the central service;
the general installation instructions above still require
separate operator activation for each institutional deployment.

## 5. Personal-data breach procedure

Assign an incident owner, deputy and monitored security/privacy contacts. Detect,
contain, preserve restricted evidence, record when the organization became aware,
and assess confidentiality, integrity and availability impacts on people.
Register **every personal-data breach**, including the reasons for not notifying.

The processor informs the controller without undue delay. A controller notifies
the competent supervisory authority without undue delay and, where feasible,
within 72 hours of awareness unless the breach is unlikely to risk individuals'
rights/freedoms. Explain delays and provide information in phases if needed.
Inform affected people without undue delay where the breach is likely to create
high risk, subject to the legal exceptions. Do not automatically send private logs
or manuscripts to GitHub, providers, authorities or users.

Restricted incident record: ID; discovery/awareness UTC; reporter/owner; affected
systems and data categories; approximate people/records; likely consequences;
containment and recovery; risk and notification decisions/reasons; authority and
individual notifications/times; processor notices; corrective actions; review date.
Use synthetic tabletop and restore exercises to test responsibilities and timing.

## 6. Institutions, providers and international transfers

Map controllers/processors/joint controllers per activity. A software maintainer
is not automatically controller for an institution's independently hosted data.
Where hosting/processing is on an institution's behalf, conclude the Art.28
agreement before processing: scope, duration, data/people, instructions,
confidentiality, security, subprocessor authorization/change notification,
rights/incident assistance, deletion/return, audits and international transfers.

Inventory actual hosting, mail, OJS/OMP, Office, identity, storage, translation,
reference/research and AI providers, including locations, recipients, subprocessors
and enabled data flows. Record applicable adequacy decisions or safeguards and
required transfer assessments; user initiation of a connection does not waive
these obligations. Disable unused integrations and minimize transmitted content.
Perform DPIA screening before high-risk deployments, especially sensitive or
large-scale research data. Assess Art.9 conditions where special-category data
is involved, Art.30 records and Art.37 DPO criteria; do not declare them universal
or automatically exempt a small provider from recurring processing records.

## 7. Cookies and device storage

Inventory cookies, local/session storage and SDK/network behavior on web/native
and the documentation site. The current change adds no tracking, analytics or
consent checkbox. Classify by actual purpose; not every local-storage use is exempt.
If all storage is strictly necessary for a requested service, explain it without
an unnecessary consent banner. Before adding optional tracking, implement prior
purpose-specific opt-in, equally accessible refusal, withdrawal and a minimal
consent record. Prevent the optional technology from running before choice.

## 8. Conditional regulatory register

Keep each decision with legal entity, deployment/service scope, evidence,
responsible owner and next review date. No eligibility decision is made by code.

| Regime | Required determination and resulting work |
| --- | --- |
| Hungarian cybersecurity law / NIS2 | Assess the actual operator's sector, size and designation under Act LXIX of 2024; covered operators need the applicable registration, risk/security, incident and audit duties. Software use alone does not determine scope. |
| Cyber Resilience Act | Assess manufacturer/commercial distribution versus noncommercial FOSS or qualifying steward roles and remote-processing scope. In-scope manufacturer Art.14 reporting applies from 11 September 2026 (24h early warning / 72h notification); the main obligations apply from 11 December 2027. Steward Art.24(3) reporting starts 11 December 2027. Prepare vulnerability handling, supported-update policy, technical documentation/SBOM, required conformity evidence and reporting only for the applicable role/scope. No CE/compliance claim is created here. |
| Accessibility | Assess public-sector operator obligations under Act LXXV of 2018, and separately EAA-covered services/products and exemptions. Where applicable provide tested keyboard/screen-reader access, an accurate accessibility statement, feedback and enforcement contacts. Automated UI tests alone are insufficient. |

Before declaring compliance, fill the controller notice, assign real staff,
activate and verify actual retention/backup processes, sign necessary agreements
and obtain the relevant role/scope assessments. A source merge is not that evidence.

## Official references

- [GDPR](https://eur-lex.europa.eu/eli/reg/2016/679/oj): Arts.5–6, 9, 12–22, 25, 28, 30, 32–37, 44–49 and 89.
- [EDPB: individual rights](https://www.edpb.europa.eu/sme/be-compliant/respect-individuals-rights_en).
- [EDPB: cookie consent](https://www.edpb.europa.eu/contact/frequently-asked-questions_en).
- [Commission: breaches](https://commission.europa.eu/law/law-topic/data-protection/information-business-and-organisations/obligations_en).
- [CRA open source](https://digital-strategy.ec.europa.eu/en/policies/cra-open-source), [reporting](https://digital-strategy.ec.europa.eu/en/policies/cra-reporting), [implementation](https://digital-strategy.ec.europa.eu/en/factpages/cyber-resilience-act-implementation).
- [Hungarian cybersecurity act](https://njt.jog.gov.hu/jogszabaly/2024-69-00-00).
- [Hungarian public-sector accessibility act](https://njt.jog.gov.hu/jogszabaly/2018-75-00-00).
- [EAA scope](https://eur-lex.europa.eu/legal-content/EN/ALL/?uri=legissum:4403933).

## API compatibility and architecture

Use `/api/v1/privacy` and `/api/v1/account/data` for new clients. The original
`/api/privacy` and `/api/account/data` remain shared-handler compatibility facades
with deprecation headers and content-free route-usage events. There is no removal
date yet. Both aliases share authentication, no-store behaviour and the same export
quota; switching paths cannot reset it. Deploy the API before updated clients.

The executable DTO/error contract and generated OpenAPI are described in
[ADR-034](../architecture/adr-034-privacy-api-and-account-overview.md). Existing
identity/API/privacy release gates include `npm run test:privacy`; source tests do
not replace operator notice review or deployed-system acceptance. No new database
migration is introduced by this boundary repair.


## Optional in-app feedback

The Studio feedback form can submit a bug report, suggestion or completed test
note to the **selected instance operator**. Receiving is disabled unless
`OMI_FEEDBACK_RECIPIENT` is configured. Self-hosted/institutional instances do
not transmit feedback to the central OMI by default. Reports are authenticated
and rate-limited, but do not include the authenticated account identity in the
message. Contact e-mail is voluntary; basic technical details (broad platform,
build version, interface locale) are separately opt-in. A minimal UI language code is always sent with the report solely to translate its field labels, independent of diagnostic consent. Manuscript contents,
notes, log files, screenshots and device identifiers are never gathered automatically.

The submitted report is delivered via the instance's local mail transport rather
than stored in a new Studio database table. The operator must restrict mailbox
access, verify and document retention/deletion and backup practices, and handle
applicable data subject requests. For the central instance, confirm alignment
with the previously defined one-month retention default. Update the actual
public privacy notice **before** enabling the receiving mailbox. See
[In-app feedback](../release/studio-in-app-feedback.md) for the deployment and
acceptance checklist.
