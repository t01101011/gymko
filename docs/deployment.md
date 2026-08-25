# M0–M1 deployment and rollback

## Preflight

Run `infra/scripts/vps62-preflight.sh` over SSH and save its output. Review capacity, occupied ports, Docker storage, and the active reverse proxy. This script is read-only. Do not restart, reload, replace, or reconfigure any existing service during preflight.

## Deploy

1. Select a new unoccupied internal route/port and an isolated `/srv/gymko` directory. The Compose default binds only `127.0.0.1:3310`; override with `GYMKO_PORT` only after checking listeners.
2. Generate `SESSION_SECRET` with at least 32 random bytes; keep it outside Git.
3. Set `TRUSTED_ORIGINS` to the exact browser origin(s), comma-separated, then run `docker compose config` and `docker compose build`. For the isolated port-3310 SSH-tunnel validation deployment, trust both `http://localhost:3310` and `http://127.0.0.1:3310`; they are distinct origins, and no wildcard or arbitrary loopback port is accepted.
4. Start only Gymko: `docker compose up -d gymko`.
5. Verify `/health/live` and `/health/ready` from the host before adding the reviewed Caddy route.
6. Add only the Gymko virtual host from `infra/caddy/Caddyfile.example`; validate the complete Caddy config before any reviewed reload.
7. Run browser, REST, PAT, and MCP smoke flows with test accounts.

For M1 staging, bind only `127.0.0.1:3311` with an isolated staging volume and exact trusted origins `http://127.0.0.1:3311,http://localhost:3311`. Never bind local Gymko to port 3310: `127.0.0.1:13310` remains the SSH tunnel to production. Before promotion, exercise five golden profiles (short beginner, standard beginner, intermediate, advanced, and red-flag veto), then verify browser and MCP generate/read/complete paths against the same staging database.

## Backup and restore

Run `node scripts/backup.mjs data/runtime/gymko.db backups/gymko-<timestamp>.db`; copy the database and manifest to an encrypted external target. A backup is valid only after `node scripts/restore-smoke.mjs <backup>` succeeds in a clean container/runtime.

## Rollback

1. Remove only the Gymko virtual-host route and perform a reviewed Caddy reload.
2. Run `docker compose stop gymko`; do not run `down -v` because it destroys durable data.
3. Restore the prior image tag and database backup into a new isolated volume, run restore smoke, then start only Gymko.
4. Re-check existing services and listening ports. If migrations 1–2 were newly applied to an empty instance, rollback is container/volume removal; existing populated databases are restored from the pre-deploy backup rather than down-migrated. Migration 2 adds extended onboarding, immutable program versions, daily sessions, and idempotent workout events; it is not down-migrated in place.

Remote deployment remains a human validation gate because production route, DNS, and target credentials are not stored in this repository.
