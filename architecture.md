# Gymko Architecture

Gymko is an open-source, self-hosted, agent-first fitness and nutrition application. It is designed for a small private group and exposes the same product capabilities through a browser, REST/OpenAPI, MCP, and a portable Agent Skill.

## Design goals

- Ship one user workflow through every product surface instead of building isolated backend and frontend phases.
- Keep health-related calculations deterministic, versioned, testable, and independent of language-model output.
- Use one canonical application/service layer for web, REST, MCP, jobs, and CLI clients.
- Run the initial product as a simple single-node deployment with SQLite.
- Minimize sensitive data, especially precise location and health context.
- Keep migration to PostgreSQL possible if measured usage outgrows SQLite.

## System context

```mermaid
flowchart LR
    U[Browser user]
    A[Hermes / Codex / other agents]
    EXT[External data sources\nOSM / Open Food Facts]

    subgraph HOST[Self-hosted Gymko]
      RP[Caddy / TLS]
      WEB[Next.js web UI]
      API[Fastify REST + OpenAPI]
      MCP[MCP adapter]
      APP[Application services]
      RULES[Planning + nutrition engines]
      JOBS[Background jobs]
      DB[(SQLite WAL)]
      BK[Backup / replication]
    end

    U -->|HTTPS| RP
    A -->|MCP or REST + scoped PAT| RP
    RP --> WEB
    RP --> API
    RP --> MCP
    WEB --> APP
    API --> APP
    MCP --> APP
    APP --> RULES
    APP --> DB
    JOBS --> APP
    APP --> EXT
    DB --> BK
```

## Architectural boundaries

### 1. Product surfaces

- **Web UI:** onboarding, consent, account/security management, workout and meal logging, circle management, detailed history.
- **REST/OpenAPI:** canonical machine contract. All requests and responses are validated from shared schemas.
- **MCP:** curated tools for workflows already supported by the application. MCP is an adapter, not a second backend.
- **Agent Skill:** portable instructions and helper scripts that prefer MCP and fall back to REST/CLI.

No product surface may read or write the database directly.

### 2. Application services

Application services are the authorization and orchestration boundary. They:

1. authenticate the actor;
2. enforce ownership, circle membership, roles, and token scopes;
3. validate commands;
4. call deterministic domain rules;
5. persist through repositories and short transactions;
6. emit audit events;
7. return stable result/error objects.

The same service method is called by web, REST, and MCP handlers to prevent behavioral drift.

### 3. Deterministic health core

Training and nutrition calculations are implemented in versioned engines. Each consequential output stores:

- input values and units;
- formula/rule identifier and version;
- applied clamps or safety adjustments;
- output and unit;
- source/provenance metadata;
- estimate/confidence label;
- creation timestamp.

Language models may explain structured results but must not invent formulas, bypass safety vetoes, create unknown exercise/food identifiers, or silently mutate plan history.

### 4. Data layer

The initial deployment uses SQLite with:

- WAL journal mode;
- foreign keys enabled on every connection;
- a configured busy timeout;
- one logical writer process;
- explicit, short transactions;
- no database transaction held across external network calls;
- versioned migrations;
- integrity checks and restore-tested backups.

SQLite is appropriate for the intended 10–20-user deployment. Migration to PostgreSQL is triggered by measured write contention, multiple-writer requirements, large geospatial workloads, or database-enforced tenant isolation needs.

## Proposed repository layout

```text
gymko/
├── apps/
│   ├── web/                    # Next.js management and daily-use UI
│   └── server/                 # Fastify REST, MCP transport, jobs
├── packages/
│   ├── contracts/              # Zod schemas and OpenAPI generation
│   ├── domain/                 # Entities, policies, pure domain rules
│   ├── planning-engine/        # Training targets and plan generation
│   ├── nutrition-engine/       # Nutrition targets and calculations
│   ├── database/               # Drizzle schema, migrations, repositories
│   ├── auth/                   # Human auth, sessions, PATs, scopes
│   ├── integrations/           # OSM, Open Food Facts, future adapters
│   ├── mcp/                    # MCP tools, resources, optional Apps
│   └── observability/          # Audit, logs, metrics, correlation IDs
├── skills/
│   └── gymko/                  # Portable user-installable Agent Skill
├── data/
│   ├── exercises/              # Reviewed catalog and provenance
│   ├── foods/                  # Curated/imported food metadata
│   └── sources/                # Attribution and license manifests
├── docs/                       # Public product and operator documentation
├── infra/                      # Docker, Caddy, backup and restore assets
├── tests/                      # Contract, auth, integration and E2E tests
├── architecture.md
├── docker-compose.yml
└── README.md
```

## Core domain model

```mermaid
erDiagram
    USER ||--|| PROFILE : owns
    USER ||--o{ CONSENT_RECORD : grants
    USER ||--o{ SAFETY_SCREENING : completes
    USER ||--o{ GOAL : defines
    USER ||--o{ PROGRAM_VERSION : receives
    PROGRAM_VERSION ||--o{ PLANNED_SESSION : contains
    PLANNED_SESSION ||--o{ PLANNED_EXERCISE : contains
    USER ||--o{ WORKOUT_LOG : records
    WORKOUT_LOG ||--o{ EXERCISE_SET_LOG : contains
    USER ||--o{ NUTRITION_TARGET : receives
    USER ||--o{ FOOD_LOG : records
    USER ||--o{ FACILITY : confirms
    USER ||--o{ CIRCLE_MEMBERSHIP : joins
    CIRCLE ||--o{ CIRCLE_MEMBERSHIP : contains
    USER ||--o{ PERSONAL_ACCESS_TOKEN : issues
    USER ||--o{ AUDIT_EVENT : causes
```

Important invariants:

- Historical program versions, targets, logs, and measurements are immutable except through explicit correction records.
- Every physical quantity carries a unit.
- Exact coordinates are private by default and never exposed to circles.
- Facility capabilities distinguish imported claims from user confirmations.
- Food values retain source, serving basis, confidence, and verification date.
- Circle responses expose only metrics the member explicitly shares.

## Authentication and authorization

### Human sessions

The planned authentication layer uses Better Auth with secure cookie sessions, email verification, password reset, and Argon2id password hashing.

### Agent and API access

Private-beta machine access uses personal access tokens (PATs):

- the raw token is shown once;
- only a strong hash and non-secret prefix are stored;
- tokens have explicit scopes, expiry, last-used time, and revocation state;
- sensitive destructive actions remain browser-session-only;
- all mutations are auditable and use idempotency keys where clients may retry.

OAuth 2.1 for remote MCP can be added after interoperability is validated; it is not required to prove the initial product.

## Safety model

Safety rules are hard vetoes, not weighted recommendations. Planning must stop or narrow when required inputs are missing or when configured red flags, contraindications, allergy conflicts, unsupported age, pregnancy-related nutrition planning, eating-disorder risk, or unsafe goal bounds apply.

A veto returns:

- a stable machine-readable code;
- a plain-language explanation;
- the missing/conflicting inputs;
- an appropriate next action without diagnosis.

An agent or administrator cannot override these rules merely to produce a plan.

## Location and external data

- Location is requested only for an explicit nearby-facility action.
- Gymko stores a selected facility or coarse area by default, not location history.
- OpenStreetMap/Overpass data is normalized and cached server-side with attribution and source timestamps.
- Users may create private facilities and confirm equipment themselves.
- Open Food Facts is treated as community data: cached, attributed, and never assumed complete or perfectly accurate.
- External failures have bounded timeouts and return cached/manual fallbacks.

## Request and mutation flow

```mermaid
sequenceDiagram
    participant C as Web / MCP / REST client
    participant H as Transport handler
    participant S as Application service
    participant R as Domain rules
    participant D as SQLite repository
    participant A as Audit writer

    C->>H: authenticated command + optional idempotency key
    H->>S: validated actor and command
    S->>S: authorize ownership / role / scope
    S->>R: evaluate deterministic rules
    R-->>S: structured decision or safety veto
    S->>D: short transaction
    D-->>S: persisted version / log
    S->>A: redacted audit event
    S-->>H: stable result or error code
    H-->>C: transport-specific response
```

## Deployment topology

Gymko uses a two-environment promotion topology. `.141` is the dev/build/staging host; `vps62` (`100.80.129.49`) is the production host. The production application itself remains a single-VPS, single-writer deployment:

```text
.141 dev/build/staging
  ├─ source, tests, builds
  ├─ disposable staging runtime + test-only data
  ├─ staging URL: 127.0.0.1:3311
  └─ production tunnel: 127.0.0.1:13310 → vps62:3310

                    explicit user approval
                              │
                              ▼

vps62 production (100.80.129.49)
  ├─ production runtime
  ├─ production SQLite volume/data
  └─ loopback application port 3310
```

Promotion is one-way and gated: build/test on `.141`, obtain explicit user approval, then commit/push/deploy to `vps62`. A successful staging test is not evidence that production was deployed, and production must not be changed merely to prepare a review build.

The production serving topology is:

```text
Internet
  └─ Caddy :443
       └─ Gymko application (one logical writer)
            ├─ Next.js UI
            ├─ Fastify REST/OpenAPI
            ├─ MCP transport
            ├─ scheduled jobs
            └─ SQLite WAL on a persistent volume
                 └─ encrypted off-host backup/replication
```

Deployment requirements:

- staging and production use separate databases, volumes, credentials, invites, and audit evidence;
- staging uses test-only data and may be destroyed/recreated without affecting production;
- every generated invite and every smoke/verification report names the target environment and URL;
- local ports are intentionally distinct: `.141` staging uses `3311`, while `.141:13310` is reserved for the SSH tunnel to `vps62:3310`;
- no local `.141:3310` Gymko listener is used, because it is ambiguous with the production application's port;
- deployment to `vps62` requires explicit user approval after staging acceptance;
- application listens on loopback or a private Docker network;
- only Caddy exposes public HTTP(S);
- persistent paths are explicit and permission-restricted;
- migrations run as a controlled deployment step;
- readiness verifies migration state, SQLite pragmas, and writable storage;
- shutdown is graceful and bounded;
- backup and restore commands are documented and exercised;
- unrelated services on a shared VPS are not restarted or reconfigured by Gymko deployment.

## Observability and privacy

- Structured logs use correlation IDs and stable error codes.
- Secrets, PATs, password material, precise coordinates, and detailed health text are redacted.
- Audit events record actor, action, object, outcome, and timestamp without copying sensitive payloads.
- Health/readiness endpoints contain no private data.
- External adapter latency and fallback behavior are measured separately from local API latency.

## Testing strategy

Every vertical product slice includes:

- unit tests for rules and numeric boundaries;
- golden fixtures for deterministic plan generation;
- contract tests for OpenAPI and MCP;
- repository tests against real SQLite;
- adversarial authorization tests;
- idempotency and replay tests;
- browser and MCP happy-path tests;
- migration and backup/restore smoke tests when persistence changes.

A slice is complete only after it is deployed and the named user outcome works end to end.

## Evolution path

Gymko deliberately starts small. Future changes are evidence-gated:

- **PostgreSQL/PostGIS:** only after measured contention, multiple-writer, or geospatial need.
- **Multiple application replicas:** only after moving away from the single SQLite writer.
- **OAuth 2.1 remote MCP:** after PAT-based interoperability proves the workflows.
- **Native mobile/health imports:** after web/agent retention proves value.
- **Image-based meal or form analysis:** after accuracy, privacy, and cost gates.

This keeps the downloadable agent-facing product understandable and self-hostable instead of turning the first release into a distributed-systems hobby project.
