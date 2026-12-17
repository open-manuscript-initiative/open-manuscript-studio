# ADR-024: Enable manuscript collaboration in production

- Status: Accepted
- Date: 2026-09-27
- Supersedes: ADR-023's production-disabled default in section 6, its matching consequence, and the default-off deployment instructions in implementation step 4. All other ADR-023 design and authorization decisions remain in force.

## Context

Studio now has invitation-authorized manuscript collaboration with PostgreSQL-backed Yjs snapshots, connection tickets, role checks, reconnect recovery, and a production WebSocket listener. The feature has its own migrations and deployment route. Keeping the production API default disabled leaves the shipped editor and invitation flow unavailable after deployment, even though the server implementation and storage are present.

The current supported production profile is a single VPS. Its API process also hosts the collaboration WebSocket listener on loopback port 3022, and Plesk forwards `/collaboration/ws` to that listener. PostgreSQL remains authoritative for identity, invitations, memberships, and durable collaboration snapshots. Accepted invitation membership remains mandatory before a collaborator can access a manuscript.

## Decision

1. In `NODE_ENV=production`, manuscript collaboration is enabled by default. An explicit `MANUSCRIPT_COLLABORATION_ENABLED=false` remains an operator-controlled emergency switch. Development and test environments remain disabled unless explicitly enabled.
2. Production deploys must run the collaboration migrations and expose `/collaboration/ws` through the Plesk provisioning route before the editor can establish a WebSocket connection. The deploy workflow verifies that the API reports collaboration enabled. The root provisioning script remains a separate, explicit server setup action; the deployment workflow does not edit Plesk configuration.
3. Enabling the server capability does not grant manuscript access. Authors still invite an account, and the invitee must sign in with the matching account and accept before membership authorizes collaboration.
4. The supported production profile remains single-node. PostgreSQL snapshots survive API restarts, while live Yjs documents and awareness fanout remain process-local. Horizontal API/WebSocket scaling is unsupported until a shared update and presence backplane, document ownership coordination, and recovery tests are adopted.
5. The OMI schema/container contract, existing manuscript save/export validators, and review workflow authority remain unchanged.

## Consequences

- New production deployments expose the feature without a separate feature-flag activation step.
- Existing systemd environment files that explicitly contain `MANUSCRIPT_COLLABORATION_ENABLED=false` continue to override the production default and must be updated by the server operator.
- Operators can disable the feature explicitly if the WebSocket route or database dependency is unavailable.
- Deploy verification catches a disabled production API rather than silently serving an editor without collaboration.


## Production verification and Plesk troubleshooting

On 2026-12-06 the production operator reported that local editing worked before invitation, while both participants could chat but neither could edit after sharing. The existing Nginx rules exposed the demo on ports 3020/3021 and REST on port 3001, but did not expose the production WebSocket listener. After adding the production proxy, the operator confirmed that shared editing worked. This is operator-reported functional evidence, not a simultaneous-edit, reconnect, revocation or durability test.

### Plesk migration

The Studio API owns the production WebSocket. A separate service for the retired sponsor prototype is unnecessary. The deployment still checks the REST capability, the loopback WebSocket and the public WebSocket. It no longer installs, starts or probes the prototype.

1. For a host with manual Plesk settings, save the current Additional nginx directives. Keep the existing production location and the rules for the API, integrations and print rendering. Remove only the two old locations `/collaboration-demo/api/` and `/collaboration-demo/ws` and their demo marker comments. Some installs put the production location **inside** those markers. Keep it exactly once.
2. Deploy the Studio revision containing this change. The normal static site sync removes the old demo assets. Check that the **current** deployment passed both WebSocket probes.
3. For an existing host with the old systemd service, or to provision the proxy from the shell, review [the migration script](../../scripts/provision-collaboration.py) from the deployed revision. Use a root-owned copy in the Plesk terminal. The default command previews the changes. The second applies them.

```sh
python3 -I /root/provision-collaboration.py
python3 -I /root/provision-collaboration.py --apply
```

The script targets the documented single-VPS paths for `studio.openmanuscript.org`. It keeps an existing production proxy and can add a missing one once the local API is running. It rejects ambiguous rules and custom combined sudo grants. Review those manually before retrying. It validates the local WebSocket, reconfigures Plesk for a changed vhost, checks Nginx and verifies the public upgrade. A failed proxy change restores the prior vhost file before retiring any service.

The script removes only the dedicated demo restart grant and disables the old unit. It moves the unit, its environment file, synthetic data and remaining demo assets to a restricted recovery directory in `/var/backups`. It leaves the Studio API unit and PostgreSQL untouched. Keep the backup private because it may contain old credentials. After verifying the migration, dispose of it under the host's retention policy. The script does not change remote hosts or restart the Studio API.

### Standalone production rule

For a fresh Plesk domain, open Apache & nginx Settings → Additional nginx directives. Add this rule only if it is missing.

```nginx
location ^~ /collaboration/ws {
    proxy_pass http://127.0.0.1:3022;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_connect_timeout 10s;
    proxy_read_timeout 3600s;
    proxy_send_timeout 3600s;
}
```

Check the listener and proxy after applying the configuration:

```sh
sudo nginx -t
sudo ss -ltnp | grep ':3022'
node scripts/check-collaboration-websocket.mjs http://127.0.0.1:3022/collaboration/ws https://studio.openmanuscript.org
node scripts/check-collaboration-websocket.mjs https://studio.openmanuscript.org/collaboration/ws https://studio.openmanuscript.org
```

The deploy acceptance gate checks both endpoints before disarming rollback. It validates HTTP 101, Upgrade/Connection headers and the RFC 6455 acceptance digest, without sending a ticket or accessing manuscript data. A successful handshake proves transport reachability only. HTTP 404 generally indicates a missing/misrouted proxy, 502 an unavailable upstream, and a timeout a connection or response problem. Check the actual server logs and effective Nginx configuration before concluding the cause. The production proxy remains an administrator-managed prerequisite; do not bypass authorization or expose port 3022 publicly.

For an actual institutional acceptance test use two consenting test accounts, a synthetic manuscript, and verified OWNER/EDITOR membership. Check bidirectional concurrent edits, reconnect, persistence across reload, read-only membership and revocation. Record the deployed commit and observations without exposing credentials or real manuscript content.
