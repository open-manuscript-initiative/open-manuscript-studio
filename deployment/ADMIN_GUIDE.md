# Administrator guide – self-hosted deployment

This guide is for administrators operating the Open Manuscript Studio web edition. The installer pulls the web and API images from GitHub Container Registry (GHCR) and starts them with PostgreSQL using Docker Compose. The images support `linux/amd64` and `linux/arm64`. The existing VPS release workflow remains separate.

## Supported environments

| Environment | Deployment method |
| --- | --- |
| Linux server | Docker Engine and the Docker Compose plugin, directly on the server |
| Windows Server 2022/2025 | Ubuntu Server virtual machine under Hyper-V; run the Compose stack inside the VM |
| Windows 10/11 for evaluation | Docker Desktop with Linux containers |

The application is made of Linux containers. Do not use the Windows-container Docker Engine on Windows Server for this package. Assign a stable IP address or DHCP reservation to the Hyper-V guest. Docker Desktop on Windows 10/11 is suitable for development and evaluation.

## Prerequisites and networking

- A Linux server or Ubuntu Server virtual machine.
- Docker Engine and the `docker compose` plugin. `install.sh` checks that they are available.
- For a public deployment, a DNS name and a TLS-terminating reverse proxy (for example, an existing Nginx, Caddy, or Traefik setup).
- Set `PUBLIC_ORIGIN` to the exact address users will open: scheme, hostname, and port if applicable, without a trailing slash.
- The database, API, and web containers communicate over the internal Compose network. Expose only the reverse proxy's HTTPS port publicly.

By default, the Studio HTTP port listens on `127.0.0.1:8080`. On Linux, point the reverse proxy at that address. Do not expose ports `3001`, `3022`, or `5432` to the public network.

## Install on Linux

1. Download or clone the Studio repository, or obtain its deployment bundle. The prebuilt Docker images are pulled from GHCR, so the server does not need the source tree or a local image build toolchain.
2. Enter the deployment directory:

   ```sh
   cd open-manuscript-studio/deployment
   ```

3. Copy the sample environment and set your public address. For example:

   ```sh
   cp .env.example .env
   ```

   In `.env`, set `PUBLIC_ORIGIN` to a value such as `https://studio.example.org`. When using a reverse proxy, leave `STUDIO_BIND_ADDRESS=127.0.0.1`. The installer generates random database and integration-encryption secrets if the sample values are still present.

4. Run the installer:

   ```sh
   ./install.sh
   ```

   The script creates `deployment/.env`, applies file permissions, creates a sample SMTP configuration, pulls the API and web images, and starts the containers. In an interactive terminal, it also offers to register this instance in the public directory. If you opt in, it prints the exact DNS TXT record fields to add; the listing remains pending until domain verification succeeds. On the first run, edit `msmtprc` with working mail relay settings; invitation and password-reset messages will not work without SMTP.

5. Configure the reverse proxy to use `http://127.0.0.1:8080` as the Studio upstream. The proxy should forward the `Host` header, set `X-Forwarded-Proto: https`, and allow WebSocket upgrades. TLS is handled by the proxy; this Compose package does not issue certificates.
6. Open the HTTPS address configured in `PUBLIC_ORIGIN` and complete the checks below.

### Configure SMTP

Edit `deployment/msmtprc` with your mail provider's SMTP settings. The file contains a password, so do not commit it to Git or include it in a public backup. The unprivileged `node` user (UID 1000) inside the container reads it:

```sh
chmod 600 msmtprc
sudo chown 1000:1000 msmtprc
docker compose -f compose.yml restart api
```

Treat invitations and password resets as unavailable until a test message is delivered successfully.

## Install on Windows Server with Hyper-V

1. Create an Ubuntu Server virtual machine in Hyper-V and assign it a stable IP address or DHCP reservation.
2. Install Docker Engine and the Compose plugin inside the Linux guest. Follow the Linux installation steps above on the VM.
3. In the VM's `deployment/.env`, set:

   ```dotenv
   STUDIO_BIND_ADDRESS=0.0.0.0
   STUDIO_HTTP_PORT=8080
   PUBLIC_ORIGIN=https://studio.example.org
   ```

4. Allow `8080/tcp` through the VM firewall, restricting the source to the Windows host or the upstream reverse proxy address. Do not allow access from the entire internet.
5. Configure the reverse proxy on the Windows host or a separate proxy machine to forward to port `8080` on the VM. If the proxy runs on Windows, use the Linux VM's network address as its upstream.
6. Confirm that the domain's DNS record points to the public address of the TLS proxy. Open the public HTTPS address in the browser, not the VM's HTTP port.

Docker Desktop is not a supported deployment method on Windows Server for this package.

## Checks after first startup

Run these commands from the deployment directory:

```sh
docker compose -f compose.yml ps
docker compose -f compose.yml logs --tail=100 api
docker compose -f compose.yml logs --tail=100 web
docker compose -f compose.yml exec postgres pg_isready -U omi_studio -d omi_studio
```

Verify in a browser and with your own workflow:

- The web interface loads at the public HTTPS address.
- The API responds; its health endpoint is `/api/health`.
- Invitation or password-reset messages arrive after SMTP is configured.
- Collaboration WebSocket connections work if real-time collaboration is enabled.
- External services work if optional OJS/OMP, identity, ORCID, cloud storage, or catalogue integrations are configured.

Optional service environment variables are documented in `server/.env.example`. Put credentials in this installation's `deployment/.env`; do not commit them.

### Publication signatures

Run `docker compose exec -T api node dist/cli/signatureAcceptance.js check` to check configured services without contacting providers. A `configuration-only` result can include disabled services. Append `tsa` or `qes` to require the corresponding configuration. For the separate, opt-in service tests see the [operator instructions in Hungarian](../docs/publication-signatures.hu.md#szolgáltatói-elfogadás).

Keep `OMI_TSA_URL` empty and `OMI_TSA_REQUIRED=false` for free initial signing. The [publication lifecycle guide](../docs/publication-signatures.hu.md#publikációs-életciklus) covers personal TSA files, operator binding, optional PKP polling and separate institutional consent. Apply the database migration before deploying the API.

### EuroOffice: independent service

EuroOffice is no longer embedded in OMI Studio. Deploy, administer and update Office separately. No `EUROOFFICE_URL` or `EUROOFFICE_JWT_SECRET` settings are required for Studio. DOCX import and export use the built-in Studio pipelines. See [ADR-032](../docs/architecture/adr-032-office-service-separation.md) and the [runbook](../docs/server/eurooffice-separation-runbook.md).

## Backup and restore

Before upgrades and on a regular schedule, back up both databases:

```sh
docker compose -f compose.yml exec -T postgres pg_dump -U omi_studio -d omi_studio --format=custom > omi_studio.dump
docker compose -f compose.yml exec -T postgres pg_dump -U omi_studio -d omi_identity --format=custom > omi_identity.dump
```

Store `.env` and the dumps in a protected location separate from the server. Without `INTEGRATION_MASTER_KEY`, previously stored third-party service credentials cannot be decrypted. The `msmtprc` file may also contain secrets.

Before restoring, stop the API and web services, then restore only into suitably prepared databases. The [deployment README](README.md#backup-and-restore) contains the restore commands and a complete example. As part of maintenance, test a restore in a separate test environment.

## Upgrade

1. Back up the databases and configuration.
2. Set `STUDIO_IMAGE_TAG` in `.env` to `latest` or the desired published version tag; preserve the existing `.env`, `msmtprc`, and PostgreSQL data.
3. From the `deployment/` directory, pull and start the services:

   ```sh
   docker compose -f compose.yml pull
   docker compose -f compose.yml up -d
   docker compose -f compose.yml ps
   ```

The API runs database migrations during startup. Run only one API instance at a time. If checks fail after an upgrade, inspect the API logs and restore the database from backup in step with the application version rollback.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| The website cannot be reached | Run `docker compose ps`; check the port, DNS, proxy upstream, and firewall |
| The proxy returns 502 | Run `docker compose logs --tail=100 api web`; the API may still be migrating or may not be healthy |
| Login or CORS errors | Make sure `PUBLIC_ORIGIN` exactly matches the browser's HTTPS address; rebuild the web container after changing it |
| Email is not delivered | Check the `msmtprc` host, port, TLS, username, and sender, then check file permissions and API logs |
| Collaboration WebSocket does not connect | Allow WebSocket upgrades in the reverse proxy; make sure the domain and `PUBLIC_ORIGIN` match |
| The VM cannot be reached from Windows Server | Check the VM's stable IP, `STUDIO_BIND_ADDRESS=0.0.0.0`, and the VM firewall rule restricted to the proxy |

Useful logs:

```sh
docker compose -f compose.yml logs --tail=200 api
docker compose -f compose.yml logs --tail=200 web
docker compose -f compose.yml logs --tail=100 postgres
```

## Public Studio server directory

The server chooser reads the same-origin `/studio-servers.json` directory shipped with the web application and native clients. It is a curated list of registered server origins, not a live availability check or a security certification. New public entries should be added only with the operator's consent after verifying that the HTTPS origin serves a compatible Studio web application and API. Submit directory changes through a pull request to this repository. Users can still enter an unlisted server address manually. In a browser, choosing a server opens that server's own web application, keeping login cookies first-party; native clients point their API connection to the selected server.

## Deployment scope

This package provides the web application and API on your own server. Native desktop and mobile clients can select a custom Studio server from the sign-in screen or Account settings. Enter only the server origin (for example, https://studio.example.org), and use HTTPS. Switching servers signs the client out of the previous server and clears its local native session token; data stored on either server is unchanged.

## Public server directory

An operator may opt in to the public OMI Studio server directory after installing a public HTTPS instance. Registration contacts the directory API only; manuscript, login, upload, and collaboration traffic continues to go directly to the selected Studio instance.

The directory API must be configured on the registry host with a GitHub App installation for `open-manuscript-initiative/open-manuscript-studio`. Grant the App **Issues: write** on that repository and configure `OMI_SERVER_REGISTRY_GITHUB_APP_ID`, `OMI_SERVER_REGISTRY_GITHUB_INSTALLATION_ID`, and `OMI_SERVER_REGISTRY_GITHUB_PRIVATE_KEY` only on the registry host. The App records verified registrations as GitHub issues; heartbeat updates remain in the registry database and do not create commits.

From the deployment directory, start registration with:

```sh
docker compose -f compose.yml exec api npm run server:register -- --name "Research Studio" --origin https://studio.example.org
```

The CLI prints the DNS record as separate fields: type `TXT`, `Name / Host`, and `Value / Content`. Create that record in the authoritative DNS zone for the server. If your DNS provider automatically appends the zone name, enter only the host portion before the zone suffix. Put only the displayed value in the TXT content field. Never publish `OMI_SERVER_REGISTRATION_TOKEN`; keep it private in the server environment. The registration remains pending and is not listed until DNS verification succeeds. After the record has propagated, verify the domain:

```sh
docker compose -f compose.yml exec api npm run server:register -- --verify REGISTRATION_ID
```

The command displays a per-instance heartbeat token once. Add the returned `OMI_SERVER_REGISTRY_INSTANCE_ID`, `OMI_SERVER_REGISTRY_HEARTBEAT_TOKEN`, and `OMI_SERVER_REGISTRY_ORIGIN` values to the instance's `.env`, then restart the API container. The server sends a small heartbeat every five minutes. The public directory reports it online for fifteen minutes after its latest heartbeat.

The GitHub App private key and installation credentials must never be copied to a participating Studio instance. If the registry is unreachable, existing Studio instances continue to serve their users directly.


## Registry authority hardening (2026-10-21)

The registry remains Preview and is discovery only. DNS control is not editorial authority, software certification or evidence of API compatibility. `online` means only that an authenticated heartbeat was received in the last 15 minutes; it does not mean a health probe succeeded. No automatic load balancing, account migration or manuscript forwarding occurs.

Registration returns two different values: publish only `verification.value` in DNS. Keep `registrationToken` private in the server environment as `OMI_SERVER_REGISTRATION_TOKEN`; the CLI sends it as a bearer credential during verification. It expires after 24 hours and is consumed on successful activation. Expired pending requests can be replaced by starting registration again. Never publish this proof or heartbeat credentials in DNS, GitHub, browser bundles or support logs. DNS TXT chunks within each record are concatenated before comparison.

Apply `20261022080000_registry_registration_authority` before deploying the new API, then deploy API before the updated clients/CLI/website. Existing ACTIVE entries and heartbeat credentials remain valid. Legacy PENDING entries are revoked and must register again; requests without private proof are deliberately rejected on both API surfaces. `/api/server-registry` remains a compatibility facade over exactly the same handlers and rate limit instances as `/api/v1/server-registry`.

A compare-and-swap claims PENDING → VERIFYING before the GitHub side effect. Only its owner can activate and receive the heartbeat token. Unknown audit/network outcomes remain VERIFYING and are not automatically retried: the registry operator must inspect the recorded registration ID and GitHub issues, reconcile the audit, revoke the quarantined row through controlled administration, and request fresh registration. Do not reset VERIFYING to PENDING or blindly repeat an issue POST. A lost successful activation response similarly requires operator reconciliation and re-registration; secret recovery is not implied. Existing heartbeat token holders can rotate or unregister through authenticated endpoints. Token rotation, revoke and heartbeat writes all compare the current ACTIVE state and token hash atomically.

Required gates: synthetic route tests for private proof, expiry, split TXT, replay, concurrent verification, audit failure, secret redaction and both mounts; PostgreSQL tests applying both actual registry migrations, concurrent claim/rotation, revoke and legacy-pending invalidation. These are wired into the integration-state PostgreSQL CI job. A passing mock test alone does not establish database concurrency or external GitHub/DNS acceptance.

The route handles HTTP only, `serverRegistryService` owns use cases, `serverRegistryRepository` owns Prisma and conditional writes, and the GitHub audit adapter owns external publication. Registry credentials grant registry control only, never Studio accounts, manuscripts, review identities or publishing-system authority.
