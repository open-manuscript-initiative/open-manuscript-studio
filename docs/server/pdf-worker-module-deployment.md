# Standalone PDF worker module deployment

The Plesk CI/CD compiles server/dist but the isolated systemd worker loads
modules from /opt/omi-pdf-worker. An API deployment and restart alone do not
update those files. On 2026-12-02 an operator confirmed that the installed
press module lacked the partial-preflight/policy fields while server/dist
contained them. Updating the worker restored the eight-page PDF/X-4 preview
with 10/10 independent partial checks (operator screenshot, not an ISO
certificate or an automated acceptance receipt).

## Phase 1: nonprivileged drift reporting

The existing SSH deploy reports byte equality for all nine deployed worker
modules immediately after the server build. This is advisory, because a
hard gate before a separately provisioned activation mechanism would prevent
normal application deployments. It does not modify the worker, grant sudo,
or claim runtime protocol compatibility. Read-only manual command:

    bash scripts/pdf-worker-deployment.sh --compare server/dist /opt/omi-pdf-worker

Exit 0: exact module bytes match; 1: installed drift/missing files;
2: invalid candidate, directories or comparison failure. The check does not
inspect dependencies, runtime configuration, service process start time or
external tools.

## Phase 2: operator-controlled activation

Use a quiet maintenance window, with no pending PDF/EPUB requests. Stopping
the socket and service interrupts remaining jobs. Verify the currently
deployed candidate and run the existing approved build procedure as the
non-root API account. Review the nine compiled modules and independently
establish their provenance before root copies them into a private staging
tree. Never run a mutable Plesk checkout script as root via sudo or authorize
CI to run it. Do not copy entire node_modules or arbitrary paths.

From a trusted administrator-controlled copy of the merged script, install
the script to a root-owned location (e.g. /root/pdf-worker-deployment.sh).
Create a new root-owned /root/omi-pdf-worker-candidate directory, mode 0700,
with root-owned workers/, services/ and security/ subdirectories and the
nine reviewed files listed in the script, mode 0600 or 0644. Refuse to reuse
an old staging directory without reviewing its contents. Source and installed
paths and their ancestors must not be symlinks or writable by group/others.
No service secrets are needed. Do not give the web account write access to
the staging directory or root helper.

Run as root, only after staging and reviewing the exact release:

    bash /root/pdf-worker-deployment.sh --activate

The helper checks the file set, JS syntax (without executing it as root),
service state and a lock, and retains a private complete previous module set.
If bytes differ, it stops socket admission and the worker, installs all nine
files, verifies their equality, starts the socket/service and makes one
synthetic render/import round trip through the real socket. If a caught
failure occurs, it attempts to stop the service, restore the previous set
and verify the previous worker with the same smoke. If recovery fails, it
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
This PR does not install such a privilege bridge. CI exercises only the
read-only comparison on synthetic directories and shell syntax; actual
systemd activation/rollback is not exercised by hosted CI.
