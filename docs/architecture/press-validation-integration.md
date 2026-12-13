# Print-validation connection in Integrations

Studio exposes the existing independent PDF/X validator through **Integrations
→ Print validation**. A printer can check the selected workstation or the
institution's Studio processor, inspect its approved profiles, and explicitly
exercise an installed reference specimen. The same setup panel is available
from the print-production panel.

The connection screen does not validate the open publication. A successful
connection probe, a successful specimen check, and a successful check of a
finished production PDF are separate results.

## User workflow

1. Open **Integrations → Print validation → Configure**.
2. Use **Choose processing location** to select the existing local workstation
   or the current Studio server. Local pairing and native runtime startup use
   the existing PDF-processing dialog.
3. Choose **Check connection**. Studio asks that processor to inspect its
   configured validator. This sends a fixed action only, without manuscript,
   PDF or HTML content.
4. Review the engine version, deployment policy, supported standards and
   approved profiles. The initial callas adapter exposes one approved profile
   for each configured target: PDF/X-4 and/or PDF/X-1a:2001.
5. Select an available **Validation profile**, then choose **Check test
   specimen** if the operator has installed an approved sample for that profile.
   This executes the actual configured validator against the pinned local
   sample. The screen reports its result, exact specimen digest and check time.
6. Prepare the real publication in **Print production**. Its selected PDF/X
   target determines the corresponding approved validator profile. The final
   PDF must pass its own independent check before it receives a successful
   validation result.

The profile selector in the connection screen selects the specimen test. It
does not silently change a document's print settings or its ICC output profile.
PDF/X validation rules and the printer's ICC output condition serve different
purposes; the latter remains part of the production settings.

Opening or expanding the card does not start a probe. A request never changes
the processing destination or retries on another processor. Changes to the
processor, pairing, account/session or native server invalidate pending and
displayed evidence, including change-and-return sequences. Closing the panel
aborts pending work and discards its temporary connection evidence. Ordinary
account activity does not by itself change the identity of the connection.

## Meaning of the states

| State | What has been established |
| --- | --- |
| Connection not checked | No current result for this processing context. |
| Not configured | The selected processor has no full-validator executable configured. |
| Unavailable | The installed adapter could not return a valid result, or the configuration, process or protocol was unavailable. |
| Available — specimen not checked | The configured engine/version and approved profile pins were inspected. No sample or publication has passed as a consequence of this result. |
| No test specimen configured | The requested profile has no approved, pinned sample. |
| Test specimen passed | That exact installed sample passed the configured full validator. |
| Test specimen failed or could not be checked | The sample did not produce the required successful result. This must not be shown as a successful connection test. |

An installed binary responding to `--version` is not proof of an activated
license. **Check test specimen** exercises an actual validation operation; it
does not certify every standard requirement or the current manuscript. Full
profile qualification still requires independently sourced conforming and
nonconforming examples and review of the profile's coverage.

## Local and institutional ownership

For a local workstation, executables, licenses, profiles and sample PDFs remain
on that workstation. The pairing credential stays in memory. Connection
evidence is transient and is not saved as a generic integration credential.

For an institutional Studio server, the administrator controls the executable,
license, approved profiles and required/optional policy in the isolated worker.
Authorized users inspect and use these configured capabilities. A manuscript
request cannot supply a command, binary path, arbitrary PDF sample, replacement
profile or a weaker deployment policy. The API dispatches to the existing
admission-controlled PDF worker; it does not execute the vendor tool itself.

The server connection operations use the existing `pressPdf` compute
permission. A coordination-only server rejects them before processing. A
configuration probe is content-free, but it is still an explicitly requested
operation on the selected processor.

## Operator setup for the callas adapter

The general full-validator hook remains `PRINT_PDFX_VALIDATOR_BIN`, with
`PRINT_PDFX_VALIDATION_POLICY=optional` or `required`. The initial concrete
connection adapter is `scripts/callas-pdfx-validator.py`. Its existing
three-argument production invocation remains supported:

```text
omi-callas-validator pdfx-4 publication.pdf validation.json
```

The connection operations add:

```text
omi-callas-validator --probe connection.json
omi-callas-validator --test pdfx-4 sample-result.json
```

Report files must be new. These operations return bounded evidence, not the
licensed engine, full profile contents or a saved raw vendor XML report.

Use the existing root-owned configuration at
`/etc/omi-pdf-worker/callas-validator.json`. The executable and profile pins,
exact normalized version banner, exact standard edition and `qualified: true`
requirements remain in force. A profile may additionally contain:

```json
"sample": {
  "path": "/opt/omi-print/reference/approved-pdfx4.pdf",
  "sha256": "<approved-sample-SHA-256>"
}
```

The sample is an administrator-provided local PDF, not an uploaded manuscript.
Its file and ancestor paths must satisfy the adapter's existing ownership,
permission and no-symlink requirements. Its exact bytes are pinned and checked
before use. The operator must establish its source and expected outcome before
installing it. Sample validation must leave the reviewed input unchanged.

The example configuration deliberately remains unqualified and contains no
usable vendor or profile hashes. Studio does not include a commercial binary,
license, proprietary profile or certified test specimen. The supplied callas
installer and trusted-path policy are concrete Linux support; they do not prove
turnkey native Windows or macOS integration.

Qualify and test the complete engine/profile configuration under the actual
worker account and isolation before requiring it for production. A sample
success does not replace that qualification. The isolated server worker still
operates without network access; licensing must work within that environment.

See [print-production deployment and qualification](../print-production.md)
and [workstation press configuration](../../local-typesetter/workstation.md).

## Transport and evidence contract

The paired workstation accepts `POST /validate/press-connection`. For shared
processing Studio checks the server’s `pressPdf` permission, then sends one
`POST /api/v1/publication/validate/press-connection`. Deploy the API first:
the legacy `POST /api/publication/validate/press-connection` remains available
to older clients through the same authentication, permission checks and worker
handler. The new client never replays a POST on the legacy route, even on a
404. The bounded request is exactly one of:

```json
{"action":"inspect"}
```

```json
{"action":"test","standard":"pdfx-4"}
```

The public report uses `omi-press-validation-connection/1` and contains the
action, check time, deployment policy, status and a bounded profile list. A
test result echoes its requested standard. Available engine identity and
profile hashes are included; an executed sample has its own standard, SHA-256
and outcome. Strict parsers reject unexpected fields, mismatched standards,
inconsistent states and invalid digests.

The callas adapter uses the narrower internal protocol
`omi-press-validator-adapter/1`. The worker adds the public policy and timestamp.
No executable path, license secret, manuscript payload, raw process output or
vendor XML is included in the public report. A legacy full validator that does
not implement connection discovery remains usable through its existing
production contract; connection discovery is reported unavailable instead of
inventing a success.

The real production PDF continues through the existing independent-validation
stage. Its result binds the exact standard and PDF digest; connection evidence
cannot satisfy `PRINT_PDFX_VALIDATION_POLICY=required`. The existing independent
partial preflight remains a separate capability and cannot satisfy that full
validator requirement either.

## Verification scope

The browser regression file `e2e/press-validation-integration.spec.ts` uses
controlled worker reports to check explicit operations, request minimization,
local/no-fallback routing, stale result rejection, server-policy denial and
responsive presentation. These are integration tests, not PDF/X conformance
tests. Adapter and worker tests exercise schema, process, configuration and
file-identity boundaries with synthetic tools.

Real acceptance requires the installed vendor binary and license, approved
profiles, independently sourced sample files, and execution under the intended
local or institutional environment. A successful full PDF/X check is also
distinct from press-specific acceptance, production proofing and printer
approval.
