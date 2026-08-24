# Gymko

Gymko is an open-source, self-hosted, agent-first fitness and nutrition application for small private groups.

The product is designed to work through:

- a web interface for onboarding, account management, logging, history, and circles;
- REST/OpenAPI for portable integrations;
- MCP for Hermes, Codex, OpenClaw, and other compatible agents;
- a downloadable Agent Skill with REST/CLI fallback.

## Current status

Gymko is at the architecture and repository-bootstrap stage. The first vertical release will provide an invited-user login, a minimal fitness profile, scoped agent access, and deployment on a single self-hosted server.

Do not treat the current repository as a finished fitness or medical product.

## Architecture

See [`architecture.md`](./architecture.md) for system boundaries, data model, safety model, API/MCP design, SQLite operating contract, deployment topology, and evolution path.

Core direction:

```text
Browser / Agent
      ↓
Web / REST / MCP adapters
      ↓
Canonical application services
      ↓
Versioned planning and nutrition rules
      ↓
SQLite WAL + restore-tested backups
```

## Product principles

- deterministic, versioned calculations instead of prompt-generated health rules;
- one backend shared by web, REST, MCP, and agents;
- scoped PAT authentication and auditable mutations;
- privacy-minimized location and health data;
- thin vertical releases that reach a deployed user workflow quickly;
- simple one-node self-hosting before distributed infrastructure.

## Intended self-host profile

The initial target is a private group of roughly 10–20 adults on one Linux VPS using Docker Compose, Caddy, and SQLite WAL. PostgreSQL and multi-replica deployment are future migration paths, not first-release dependencies.

## Agent installation

The portable Gymko Agent Skill and MCP setup will live under `skills/gymko/` once the first executable product slice is implemented. The intended installation flow will be documented here and will not require internal planning files.

## Safety boundary

Gymko is intended for general, non-clinical fitness and nutrition support for adults. It is not a medical device and does not diagnose, treat, or replace professional care. Hard safety vetoes and supported-population boundaries are part of the deterministic application core.

## Development

```bash
pnpm install
pnpm test
pnpm typecheck
pnpm dev
```

Copy `.env.example` to a secret local environment file, create an invite through the server-side `createInvite` helper/admin bootstrap, then register through `POST /v1/auth/register`. M0 provides invite-controlled credentials, profile REST/web flows, scoped PATs, MCP service tools, Docker Compose, and restore-tested SQLite backups. See `docs/deployment.md`.

## License

Application code and original documentation are licensed under Apache License 2.0. External datasets and media must retain their own compatible licenses and attribution; they are not automatically relicensed under Apache-2.0.
