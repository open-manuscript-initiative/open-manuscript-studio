# Coordination load benchmark (LCC-12a)

LCC-12a provides a repeatable, synthetic coordination workload against the real
Studio API, Hocuspocus server and a disposable PostgreSQL cluster. It measures
20, 50 and 100 simultaneous protocol actors in separate trials. It establishes
coordination evidence; it does not complete LCC-12 or establish production
capacity. The earlier workstation measurements remain in
[Local compute performance evidence](local-compute-performance.md).

## Workload and topology

The controller starts a fresh API/server process and one client-driver process
for each cohort. Every actor has its own Hocuspocus provider, WebSocket and Yjs
document. All actors share the driver's Node event loop and heap; they are not
separate browser processes, physical devices or independent CPU cores. The API,
driver and database run on the same host over numeric IPv4 loopback.

Each cohort gets new main and identity databases with the production migrations.
Fixture setup creates synthetic accounts through the real registration service,
one document owner and editor memberships. Registration and setup finish before
measurement. Each actor then uses its own real session token to obtain a ticket
from `POST /api/collaboration/documents/:documentId/connection-ticket`, followed
by the production `/collaboration/ws` authentication and synchronization flow.
The benchmark does not replace the authentication middleware or ticket route.

The versioned profile `omi-lcc-coordination-workload/1` fixes the following:

| Parameter | Value |
| --- | --- |
| Cohorts, in order | 20, 50, 100 simultaneous actors |
| Initial content | 8,500 bytes of synthetic ASCII text in `Y.Text('synthetic-content')` |
| Edit rounds | Three, scheduled at 0, 8 and 16 seconds after the readiness barrier |
| Edits | One unique marker per actor per round: 60, 150 or 300 total |
| Process RSS sampling interval | 50 ms |
| Client trial deadline | 120 seconds |
| Whole controller deadline | 10 minutes |

The readiness barrier requires every actor to be authenticated, writable, fully
synchronized and holding the exact seed. For each round, the driver prepares all
convergence observers, then inserts every actor's marker before yielding its
event loop. Actors independently observe the complete marker set. The next round
waits for the cohort to converge and for its scheduled offset; delays are
recorded as actual offsets. The final round cannot be shortened below 16 seconds,
so the workload crosses the server's 15-second authorization recheck interval.

There is one ticket request and one connection attempt per actor. There are no
HTTP retries, redirects or WebSocket reconnections. Authentication failures,
unexpected disconnects, altered seed content, missing or duplicate markers and
timeouts fail the cohort. There is no smaller-cohort or shorter-duration fallback.

## Running a measurement

Use an unprivileged Linux account with Node.js 24, Git at `/usr/bin/git`, and
PostgreSQL 16 executables at `/usr/lib/postgresql/16/bin`. The runtime must allow
owned child processes and loopback TCP listeners. No running PostgreSQL service,
existing database URL, browser installation or external account is required.
Unset any `PG*` environment overrides before starting: the administrative
observer rejects them rather than allowing driver defaults to alter its connection.
Install the locked dependencies and build the server from the checkout being
measured. The placeholder URLs below are used only for Prisma generation:

```sh
npm ci
npm --prefix server ci
DATABASE_URL=postgresql://not_used:not_used@127.0.0.1:1/not_used \
IDENTITY_DATABASE_URL=postgresql://not_used:not_used@127.0.0.1:1/not_used \
npm --prefix server run build
```

The source must be committed and clean, including untracked files. Commit the
intended changes before collecting evidence. The receipt records the Git commit,
both lockfile hashes, Node version, host platform/resources, PostgreSQL version
and hashes of the PostgreSQL and `initdb` binaries. Rebuild after source changes.

From the repository root, choose an output directory that does not yet exist:

```sh
node scripts/benchmark-coordination-load.mjs --output benchmark-results/lcc-coordination-01
```

The command refuses an existing output directory, including an empty one.
`benchmark-results/` is ignored by Git. Each repeat needs a new directory; the
runner does not overwrite or combine earlier observations. Successful completion
requires all three cohorts. It writes `evidence.json` and a readable `summary.md`;
failed runs exit nonzero and retain the evidence available from that attempt.

The controller owns a new private PostgreSQL 16 cluster with random credentials,
SCRAM authentication, loopback-only TCP and no Unix socket listener. It never
adopts a caller's database or runs migrations against an inherited URL. Children
receive a small explicit environment and a private working directory, preventing
inherited database, proxy, loader, mail and account settings or repository dotenv
files from configuring the measured application. This is process configuration
isolation, not an operating-system egress sandbox.

## What the measurements mean

| Observation | Measurement scope |
| --- | --- |
| Server CPU and RSS | One API/Hocuspocus process: CPU time delta; start/end RSS and sampled peak |
| Client CPU and RSS | The entire Node driver containing all actors, with the same sampling method |
| Initial synchronization latency | Each actor's ticket request through authenticated seed synchronization |
| Round convergence latency | Each actor observing that round's complete marker set; also the cohort completion time |
| Client HTTP traffic | Request/response body bytes, status counts and failed requests |
| Client WebSocket traffic | Sent/received application payload bytes and message counts |
| Server traffic | Socket read/write bytes for API and WebSocket listeners, including HTTP/WebSocket framing |
| Database activity | Main/identity `pg_stat_database` before/after counters and their deltas |
| Correctness | All actors' text/state-vector digests, edit count and independently restored persisted state |

The driver window covers ticket requests through closing all actor connections.
The server window starts before those requests and includes synchronization,
three edit rounds, pending-store drain, persisted-state verification and connection
shutdown. Migration, account creation and seed creation are outside both windows.
The two process measurements therefore have deliberately different end points.
CPU values are consumed CPU time, not utilization percentages. RSS is a sampled
maximum that may miss short peaks; neither process measurement includes the
controller or PostgreSQL child processes.

Server socket bytes omit IP/TCP headers. WebSocket payload bytes omit protocol
framing and must not be added to the server bytes as extra traffic. Loopback
traffic provides no WAN latency, TLS overhead or network-capacity result.

Database snapshots use a separate administrative database after measured database
connections have closed, allowing backend statistics to flush. Their deltas cover
server startup through shutdown, including persistence verification. They report
transactions, blocks, tuples, temporary files/bytes and deadlocks, not SQL query
counts or database CPU. A statistics reset or decreasing counter fails validation.

The seed and exact marker set are fixed; Yjs concurrency can produce different
valid marker orders between runs. The fixture hash identifies the workload.
Final text and state-vector hashes prove agreement within each trial, including
the independently loaded database state; they are not golden cross-run hashes.

## Evidence validation, failure and cleanup

`scripts/lcc-load/contract.mjs` validates exact receipt shapes, bounded numeric
observations and the fixed profile. A completed trial requires the full requested
cohort, exactly one connection attempt per actor, all three complete rounds,
matching persisted text/state-vector digests, complete network observation and
zero observed publication-processing requests. Completed evidence also requires
all three trials, clean source and successful cleanup.

The controller stops its client/server children and owned database, then removes
the temporary directory after verifying its identity. Cleanup failures prevent a
completed receipt. Bounded failure codes and phases remain in the output, along
with any valid partial observations. Tokens, account/document identifiers,
document text, raw SQL and child logs are not exported. An invalid invocation or
unwritable/existing output destination can fail before an evidence file is made.

The [CI workflow](../../.github/workflows/lcc-coordination-load.yml) runs the full
fixed workload and uploads available evidence even when measurement fails.
Focused `tests/lcc-coordination-*.test.mjs` checks cover contracts, process
boundaries and real small protocol exchanges; they do not substitute for the
20/50/100-actor PostgreSQL-backed run or produce completed load receipts.

These observations do not measure PDF rendering, shared-versus-local document
processing, browser input responsiveness, per-user heap, physical-device memory,
database CPU, query count or production VPS capacity. Those comparisons and
representative device/network trials remain further LCC-12 work. A completed
receipt confirms this workload's execution and invariants, not a release verdict
or a performance threshold.
