# Standalone PDF worker module deployment

The Plesk CI/CD compiles server/dist but the isolated systemd worker loads
modules from /opt/omi-pdf-worker. An API deployment and restart alone do not
update those files. On 2026-12-02 an operator confirmed that the installed
press module lacked the partial-preflight/policy fields while server/dist
contained them. Updating the worker restored the eight-page PDF/X-4 preview
with 10/10 independent partial checks (operator screenshot, not an ISO
certificate or an automated acceptance receipt).

## Phase 1: nonprivileged drift reporting

After the server build the SSH deployment compares twelve compiled modules
with the isolated worker. This advisory check runs without sudo and leaves
the service untouched. Run the following as the deployment account in the
reviewed Studio checkout to inspect the module list and compare the files.

    bash scripts/pdf-worker-deployment.sh --list-modules
    bash scripts/pdf-worker-deployment.sh --compare server/dist /opt/omi-pdf-worker

| Report | Next step |
| --- | --- |
| `MATCH` | The two files have identical bytes. |
| `DIFFERENT` | Both files were readable and their contents differ. Review the build and plan a coordinated update. |
| `MISSING` | Check the installation history. The three additions described below may be absent on older workers. |
| `UNSAFE`, `INVALID`, `UNREADABLE` or `COMPARISON FAILED` | Inspect paths, ownership and read access before proceeding. Keep the deployment account unprivileged. |

Exit codes are 0 for a full match, 1 for differences or missing files and 2
for an invalid path, unreadable file or comparison error. File equality alone
cannot establish which modules a running process loaded or validate external
tools and configuration.

### Upgrading an older nine-module installation

The current PDF and EPUB code imports `security/workstationWorkspace.js` and
`security/workstationCancellation.js` at startup. The press validation endpoint
loads `services/pressValidationConnection.js` on demand. A worker with only the
original nine modules can fail at startup after a partial refresh. Stage **all
twelve** from the same build. Check the [separate worker prerequisites](../print-production.md),
including the worker's own pinned Zod dependency for press tasks. A missing
original module or an unsafe path requires repair before activation.

## Phase 2: operator-controlled activation

Use a quiet maintenance window, with no pending PDF/EPUB requests. Stopping
the socket and service interrupts remaining jobs. Verify the currently
deployed candidate and run the existing approved build procedure as the
non-root API account. Review the twelve compiled modules and independently
establish their provenance before root copies them into a private staging
tree. Never run a mutable Plesk checkout script as root via sudo or authorize
CI to run it. Do not copy entire node_modules or arbitrary paths.

From a trusted administrator-controlled copy of the merged script, install
the script to a root-owned location (e.g. /root/pdf-worker-deployment.sh).
Create a new root-owned /root/omi-pdf-worker-candidate directory, mode 0700,
with root-owned workers/, services/ and security/ subdirectories and the
twelve reviewed files listed in the script, mode 0600 or 0644. Refuse to reuse
an old staging directory without reviewing its contents. Source and installed
paths and their ancestors must not be symlinks or writable by group/others.
No service secrets are needed. Do not give the web account write access to
the staging directory or root helper.

Run as root, only after staging and reviewing the exact release:

    bash /root/pdf-worker-deployment.sh --activate

The helper checks the file set, JS syntax (without executing it as root),
service state and a lock, and retains a private complete previous module set.
If bytes differ, it stops socket admission and the worker, installs all twelve
files, verifies their equality, starts the socket/service and makes one
synthetic render/import round trip through the real socket. If a caught
failure occurs, it attempts to stop the service, restore the previous set
and verify the previous worker with the same smoke. A private `.absent`
marker records each of the three additions missing before activation. Recovery
removes only those newly installed files and restores any pre-existing copies.
Keep the markers with the backup. If recovery fails, the helper
requests both units stop and prints the backup path for manual recovery.
Check the actual service state in that case. No changes to units, isolation,
press.env, ICC files, dependencies or databases. Exact matches skip restart
and smoke. A power loss or SIGKILL is not a transactional rollback guarantee.

The smoke exercises the deployed systemd sandbox, not authenticated API
access or press conversion. Separately run the press validation smoke from
the reviewed checkout after that helper is merged, using the approved ICC
hash and actual validation policy. Test an authenticated preview, import and
delivery package. Do not claim PDF/X conformance from ordinary render/import
or partial preflight. Test rollback on a disposable staging host before
using this helper on production.

## Remaining automation boundary

A future unattended CI activation requires an independently provisioned,
root-owned narrow installer, candidate authentication/provenance, explicit
deployment authorization, dependency and API/worker compatibility gates,
coordination with API rollback and a tested recovery process. Never give the
SSH deployment user general root or unrestricted systemctl/installer access.
This PR does not install such a privilege bridge. CI checks shell syntax, follows static and lazy worker imports,
and exercises comparison, backup and restoration in temporary directories.
Actual systemd activation and recovery require a staging host.


## Coordinated proof helper update (existing pinned preflight installation)

The separate proof Python helper is not part of server/dist. Updating
only the twelve modules can leave the worker calling an old helper or a
missing launcher. On the reviewed release, run the following read-only
comparison before activation:

    bash scripts/pdf-worker-deployment.sh --compare-proof scripts/press-separation-proof.py /opt/omi-print/preflight

The comparison checks the Python bytes and the exact fixed executable
launcher. Exit 0 means matching bytes, 1 means missing/drifted or unsafe
installed helper/launcher, 2 means invalid candidate/prefix. This is
not proof that the running service has passed a color test.

For an existing, separately installed pinned Python environment, stage
the twelve reviewed modules as above and additionally put the exact
reviewed scripts/press-separation-proof.py into
/root/omi-pdf-worker-candidate/tools/press-separation-proof.py.
Create the tools directory root-owned and non-writable by group/others.
Install the updated reviewed deployment script into a root-owned
location and, during the maintenance window, execute:

    bash /root/pdf-worker-deployment.sh --activate-with-proof

This mode verifies trusted paths, parses Python syntax without running
the candidate as root, backs up the old module set and any existing
proof helper/launcher, records whether those files existed, stops
socket admission and updates the complete selected set. It installs
the fixed launcher (no supplied executable or shell text). It checks
the installed help and pinned pikepdf/Pillow and LittleCMS dependency
under the dedicated unprivileged account, then starts the real
sandbox and runs render/import smoke. On a caught activation error
it restores previous modules, helper and launcher, including removal
of files that did not previously exist, and attempts the previous
render/import smoke. Retain the private backup and verify recovery
if the script reports failure. The original --activate mode is
unchanged for module-only deployments. Fresh tool installs still use
the reviewed pinned installer; this mode does not reinstall packages
or update the preflight or licensed validation scripts.

This does not enable any optional feature, modify API/worker
environment files or qualify an ICC profile. Check actual deployment
configuration and installed dependencies separately. The help/import
checks outside the systemd sandbox are not proof rendering tests;
hosted CI only tests comparison and syntax. Exercise the coordinated
rollback and systemd sandbox on staging before production.

## Color acceptance and timing after activation

After matching API/worker code and helper are installed, enable the
approved diagnostic flags in the API and worker configuration as
appropriate. For the synthetic two-page color probe, the worker needs:

    PRINT_PROOF_ENABLED=true
    PRINT_OVERPRINT_COMPARISON_ENABLED=true
    PRINT_SOURCE_GAMUT_MAP_ENABLED=true
    PRINT_SOURCE_GAMUT_NAVIGATION_ENABLED=true

Ensure the selected printer profile and its approved SHA-256 are
configured. Run as an authorized non-root socket client, from the
reviewed checkout:

    /opt/plesk/node/24/bin/node scripts/acceptance/press-color-live-smoke.mjs --condition=fogra51 --icc-sha256=<approved digest>

The probe uses only fixed two-page A5 HTML, verifies the reviewed
PDF and retained source digests, the initial and second page map
binding and mask counts, then verifies fixed process proof and
overprint-comparison PNG digests/dimensions. It reports separate
elapsed times, source/PDF sizes and evidence metadata; no manuscript,
raster bytes, API credentials or service configuration are printed.
There are no automatic retries or speed thresholds. A failure is not
silently treated as a successful test. This is a real worker socket
test, not an authenticated API test, a full print standard certificate,
a monitor-proof test or a representative large-issue benchmark.
Run the separate press-validation-live-smoke.mjs for the actual
partial/full validator policy; exercise the authenticated browser
workflow and monitor profile explicitly on staging. Measure large
representative issues separately under approved load conditions.


### Optional monitor proof acceptance

After staging the matching helper and enabling
PRINT_MONITOR_PROOF_ENABLED=true in the worker and API, append --monitor
to the synthetic color probe command:

    /opt/plesk/node/24/bin/node scripts/acceptance/press-color-live-smoke.mjs --condition=fogra51 --icc-sha256=<approved digest> --monitor

This explicitly adds one monitor proof job, using a synthetic sRGB
display ICC generated by the installed pinned Pillow environment.
It does not read a physical monitor profile or any user file.
The probe checks the response protocol, original PDF and printer ICC
identity, monitor ICC digest, both fixed PNG artifact digests, dimensions,
RGB encoding and exact decompressed embedded ICC bytes, with bounded
decompression and rejection of alternate color or animation declarations.
It reports monitorProofMs separately. This checks transport and evidence,
not actual monitor calibration, full PNG decoding or display accuracy.
The browser's proof importer and actual device rendering remain separate
acceptance tasks. The default probe without --monitor is unchanged.
The CI self-test exercises the new evidence path and malformed/truncated
bundles without contacting the deployed worker.


### Automated monitor ICC transport qualification in CI

The independent preflight workflow's Ubuntu installation job also
runs `server/scripts/test-press-monitor-worker-real.mjs` as an
unprivileged user. It opens a temporary private AF_UNIX socket with
the actual Node worker handler, uses the installed fixed Python
launcher and Ghostscript/LittleCMS, and passes the binary response
through the same client monitor importer used by Studio. No mock
renderer, physical display or production credentials are involved.
A generated sRGB display profile and synthetic one-page CMYK PDF are
used. The test checks opt-in refusal, wrong PDF/ICC binding, rejected
printer-class ICC as monitor profile, nonexistent physical page,
correct proof geometry and exact embedded ICC via the client importer,
truncated response rejection, repeat success after failure, and
temporary work-directory cleanup. The Python suite separately checks
reference pixel values for both rendering intents.

The hosted CI process is not the deployed systemd sandbox. Its result
does not certify actual display calibration, color fidelity on a
physical monitor, a production ICC profile, or the real deployment's
isolation and limits. Retain the staging socket and browser acceptance
steps above. Physical display verification requires the correct
monitor profile, controlled viewing conditions and a suitable color
measurement instrument.

### Production troubleshooting record — 2026-12-03

An operator initially received the generic automatic monitor proof failure despite successful local ICC import. Worker environment flags were confirmed in the running process; the API dotenv configuration contained the same flags and the API was restarted. The optional fixed proof launcher was missing. Installing the reviewed Python helper and launcher into the existing pinned environment restored the unprivileged `--help` check, but the browser still failed. The read-only module comparison then identified four mismatches: `workers/pdfWorkerServer.js`, `services/pressPdf.js`, `services/pressPdfPython.js` and `security/pdfWorkerTransport.js`. Controlled activation of all nine modules reported exact matches and successful render/import smoke, and the next Android browser monitor-proof attempt succeeded.

For this symptom, verify both API and worker flags, check the fixed launcher under the worker identity, and compare the complete worker set before restarting or replacing packages. Use the reviewed root-owned staging/activation procedure above; do not execute mutable checkout scripts as root. The helper's existence and render/import smoke alone are not monitor-proof acceptance. If a failure persists, capture the authenticated endpoint HTTP status and inspect bounded service diagnostics; the current UI can collapse different failures into one message. Keep the existing worker isolation, resource limits and profile allowlist unchanged. The production observation does not establish full PDF/X compliance or physical display calibration. Automatic privileged deployment and finer proof failure diagnostics remain follow-up work.
