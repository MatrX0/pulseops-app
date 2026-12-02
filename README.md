# PulseOps — Mobile-First Server & API Health Monitor

![React Native](https://img.shields.io/badge/React_Native-Expo_SDK_58-000020?logo=expo)
![TypeScript](https://img.shields.io/badge/TypeScript-6.0_strict-3178C6?logo=typescript)
![Node.js](https://img.shields.io/badge/Node.js-Fastify_5-339933?logo=nodedotjs)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Drizzle_ORM-4169E1?logo=postgresql)
![Redis](https://img.shields.io/badge/Redis-BullMQ-DC382D?logo=redis)
![Push](https://img.shields.io/badge/Push-Expo_(APNs_%2F_FCM)-FFCA28?logo=firebase)

**PulseOps** is a lightweight DevOps companion and Micro-SaaS that lets developers monitor servers, APIs, SSL certificates, and inbound webhooks directly from their phone. Built for speed, reliability, and zero alert fatigue, it combines a distributed BullMQ polling engine with a flap-preventing alert state machine and categorized push notifications.

---

## Key Engineering Highlights

- **Distributed Active Polling (BullMQ + Redis):** Scheduled HTTP/HTTPS health checks (`30s`, `60s`, `5m`) with timeout tracking and status assertions.
- **Flap-Prevention Alert State Machine:** Consecutive failures are required (`UP → DEGRADED → DOWN`) and Redis-backed cooldowns are enforced before a `CRITICAL` push goes out. No false-positive 3 AM wake-ups.
- **SSL Expiry Inspector:** A TLS handshake reads each HTTPS monitor's certificate (subject, issuer, `valid_to`) at most every 12 hours. `WARNING` fires at ≤ 14 days and escalates in place to `CRITICAL` at ≤ 3 days. Each tier pages once per certificate.
- **SSRF-Safe Probing:** DNS answers are validated before every request, redirect hop *and* TLS inspection, and re-checked at connect time (DNS rebinding). Loopback, RFC 1918, link-local and cloud metadata (`169.254.169.254`) addresses are blocked.
- **HMAC-Verified Inbound Webhooks:** Per-monitor `HMAC-SHA256` signatures (`crypto.timingSafeEqual`) with timestamp tolerance and replay protection.
- **Categorized Push Notifications:** `CRITICAL` (down), `WARNING` (certificate expiring) and `RESOLVED` go out through the Expo Push API to APNs / FCM, on matching Android channels. Tapping one deep-links to the incident. Dead tokens are pruned automatically.
- **Production Hardening:** A global per-user rate limit, structured JSON logging (Pino) with request ids and secret redaction, React error boundaries and retry states on mobile, and type-aware ESLint with zero `any`.
- **Zero-Config Demo Mode:** Explore the full mobile app and simulate outages without Docker or Firebase.

---

## System Architecture

```mermaid
flowchart LR
    A["React Native (Expo)<br/>Dashboard & Push"] <-->|REST + JWT, SSE| B["Fastify API<br/>(Zod + Drizzle)"]
    B <--> C[("PostgreSQL<br/>Monitors, Checks, Incidents")]
    B --> D[("Redis / BullMQ<br/>Schedules & Cooldowns")]
    D --> E["SSRF-Safe Poller"]
    D --> S["SSL Inspector<br/>(12h sweep)"]
    E -->|HTTP Probe| F["Target Servers<br/>& APIs"]
    S -->|TLS Handshake| F
    E --> G["Alert Engines<br/>(Flap Prevention, SSL Tiers)"]
    S --> G
    H["External Webhooks<br/>(HMAC-SHA256)"] --> B
    G -->|CRITICAL / WARNING / RESOLVED| I["Expo Push API<br/>→ APNs / FCM"]
    I -.->|Deep Link pulseops://incident/:id| A
```

---

## Monorepo Structure

```text
pulseops-monorepo/
├── docker-compose.yml       # PostgreSQL 16 + Redis 7
├── eslint.config.mjs        # Type-aware lint for api + shared
├── apps/
│   ├── mobile/              # Expo Router app: dashboard, incidents, console, demo mode, push
│   └── api/                 # Fastify API, BullMQ poller + SSL inspector, alert engines, push dispatcher
│       └── src/scripts/seed.ts   # Portfolio demo data
└── packages/
    └── shared/              # Zod schemas, DTOs, alert state machine, SSL tiers, SSRF address rules
```

---

## Getting Started

### Prerequisites
- Node.js `>= 22.9` and pnpm `>= 10`
- Docker Desktop (PostgreSQL 16 + Redis 7)
- Expo Go, an iOS Simulator or an Android Emulator (or a browser for the web preview). Real push notifications need a development build (see [Push notifications](#push-notifications)).

### 1. Install
```bash
pnpm install
```

### 2. Start infrastructure
```bash
docker compose up -d --wait   # Postgres on localhost:5433, Redis on localhost:6379
```
Postgres is published on **5433** so it doesn't collide with a locally installed server (override with `POSTGRES_PORT`).

### 3. Configure, migrate and seed the API
```bash
cp apps/api/.env.example apps/api/.env      # then set JWT_SECRET (>= 32 chars)
pnpm --filter api db:migrate
pnpm --filter api db:seed                   # demo@pulseops.dev / pulseops-demo
```
The seed creates four monitors (API Gateway, Auth Service, Payment Webhook, Staging DB Proxy) pointing at public `httpbin.org` endpoints, plus 24h of latency history, three resolved incidents with full timelines and a webhook log. It refuses to touch an existing demo account; `pnpm --filter api db:seed --reset` recreates it. It also refuses to run with `NODE_ENV=production`.

### 4. Run
```bash
pnpm --filter api dev       # Fastify API + BullMQ poller + SSL inspector in one process
pnpm --filter mobile start  # Expo; set EXPO_PUBLIC_API_URL in apps/mobile/.env to use the live API
```
`PROCESS_ROLE=api|worker` (or `pnpm --filter api dev:api` / `dev:worker`) splits the HTTP API from the workers. `--exit-after=<seconds>` shuts the process down cleanly, which helps in smoke tests and CI.

> **No backend?** Tap **Enter demo mode** on the login screen: a full offline simulation with a week of history,
> live checks, and an outage simulator (Console → Settings) that walks a monitor through `DEGRADED → DOWN → UP`.

### Environment variables

**`apps/api/.env`**, validated with Zod at boot:

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `DATABASE_URL` | — (required) | PostgreSQL connection string |
| `REDIS_URL` | — (required) | Redis for BullMQ, streaks, cooldowns and SSE fan-out |
| `JWT_SECRET` | — (required, ≥ 32 chars) | Signs access tokens |
| `JWT_EXPIRES_IN` | `7d` | Token lifetime (`15m`, `12h`, `7d`) |
| `HOST` / `PORT` | `0.0.0.0` / `4000` | HTTP listener |
| `CORS_ORIGIN` | `*` | Comma-separated origins |
| `PROCESS_ROLE` | `all` | `all`, `api` or `worker` |
| `WORKER_CONCURRENCY` | `10` | Parallel HTTP probes |
| `RATE_LIMIT_PER_MINUTE` | `300` | Global budget per signed-in user (per IP when anonymous) |
| `PUSH_PROVIDER` | `log` | `log` only logs alerts; `expo` delivers through the Expo Push API |
| `EXPO_ACCESS_TOKEN` | — | Only if "enhanced push security" is enabled for the Expo project |
| `NODE_ENV` / `LOG_LEVEL` | `development` / `info` | Development pretty-prints; other envs emit JSON |
| `SEED_TARGET_BASE` | `https://httpbin.org` | Seed only: base URL of the demo monitors (must be public) |

**`apps/mobile/.env`**, all optional:

| Variable | Purpose |
| :--- | :--- |
| `EXPO_PUBLIC_API_URL` | API base, e.g. `http://localhost:4000/api/v1` (Android emulator: `http://10.0.2.2:4000/api/v1`). Unset = demo only. |
| `EAS_PROJECT_ID` | Expo project UUID (`eas init`); required for push tokens. Read by `app.config.ts`. |
| `GOOGLE_SERVICES_JSON` | Path to the Firebase Android config (FCM). Read by `app.config.ts`; the file is gitignored. |

---

## Push notifications

Locally the API runs with `PUSH_PROVIDER=log`: every alert is written to the log (`module=push`) and nothing leaves your machine. To deliver real pushes:

1. **Expo project:** run `npx eas init` in `apps/mobile`, then put the project UUID in `EAS_PROJECT_ID`.
2. **Android (FCM v1), Firebase project `pulseops-43a17`:**
   1. In the Firebase console, add an Android app with package **`dev.pulseops.app`**.
   2. Download `google-services.json` into `apps/mobile/` (it is gitignored) and set `GOOGLE_SERVICES_JSON=./google-services.json`.
   3. Create a service-account key (Project settings → Service accounts) and upload it with `npx eas credentials` → Android → *Google Service Account Key for FCM V1*. Never commit the key.
3. **iOS:** `eas build` generates the APNs key when you enable push for the project (paid Apple Developer account).
4. **Build a development client:** `npx eas build --profile development`. Expo Go on Android cannot receive remote pushes.
5. **API:** set `PUSH_PROVIDER=expo` and restart.

After sign-in, the app registers its token (`POST /api/v1/devices/push-token`) and shows the state in **Console → Settings → Push notifications**. Signing out unregisters it. Tapping a notification opens `pulseops://incident/<id>`. While the app is in the foreground, the in-app banner (driven by SSE) takes over and the system banner stays quiet.

| Category | Sent when | Android channel | iOS |
| :--- | :--- | :--- | :--- |
| `CRITICAL` | Monitor DOWN (flap-prevented), or certificate ≤ 3 days / expired | `critical` (max importance) | time-sensitive |
| `WARNING` | Certificate ≤ 14 days | `warning` | active |
| `RESOLVED` | Monitor back UP, or certificate renewed | `resolved` (silent) | passive |

---

## API

All routes live under `/api/v1`. Bodies, params and responses are validated with the Zod schemas in `packages/shared`. Every response carries `x-request-id` (a well-formed incoming one is echoed) and `x-ratelimit-*` headers.

| Method | Route | Notes |
| :--- | :--- | :--- |
| `POST` | `/auth/register`, `/auth/login` | Returns `{ token, user }` (JWT). Rate limited per IP. |
| `GET` | `/auth/me` | Current user. |
| `GET` `POST` | `/monitors` | List with 24h uptime, sparkline and certificate details / create (SSRF-checked, scheduled in BullMQ, HTTPS queued for SSL inspection). |
| `GET` `PATCH` `DELETE` | `/monitors/:id` | `PATCH { "paused": true }` pauses and unschedules; a URL change resets and re-inspects the certificate. |
| `GET` | `/monitors/:id/checks?limit&before` | Newest-first keyset pagination on `(monitor_id, checked_at DESC)`. |
| `GET` | `/monitors/:id/metrics?range=24h` | p50 / p95 / uptime and a bucketed series (`24h` or `7d`). |
| `POST` | `/monitors/:id/trigger` | Run a check now; the result feeds the alert engine. |
| `GET` | `/monitors/:id/webhook` | Signing secret and header names for inbound webhooks. |
| `GET` | `/incidents?status&severity&kind&monitorId` | `status=active` means OPEN + ACKNOWLEDGED; `kind` is `AVAILABILITY` or `SSL_EXPIRY`. |
| `GET` | `/incidents/:id` | One incident with its timeline. |
| `POST` | `/incidents/:id/acknowledge` | Idempotent; `409` once resolved. |
| `POST` `DELETE` | `/devices/push-token` | Register / unregister an Expo push token for the caller (a token moves to the last account that registers it). |
| `POST` | `/webhooks/:source` | HMAC-signed ingestion: `github_actions`, `stripe`, `ci_cd`, `cron_heartbeat`, `custom`. |
| `GET` | `/webhooks?q&severity&monitorId` | Full-text search over payloads; `severity` is `ok`, `warn`, `fail` or `rejected`. |
| `GET` | `/stream` | Server-Sent Events: `check.created`, `monitor.status`, `monitor.ssl`, `incident.opened`, `incident.updated`, `webhook.received`. |
| `GET` | `/health` | Database liveness (outside `/api/v1`, not rate limited). |

### Alert engine (flap prevention)
Consecutive outcomes are counted in Redis (`MULTI` + `INCR`). The transition is a pure function shared with the mobile demo:

- `UP → DEGRADED` on the first failure, with no alert
- `DEGRADED → DOWN` after `failure_threshold` consecutive failures (default **3**): one CRITICAL incident, guaranteed by a partial unique index
- `DOWN → UP` after `recovery_threshold` consecutive successes (default **2**): the incident resolves and records `duration_sec`
- `alert:cooldown:{monitorId}` keeps a flapping monitor from paging twice within 10 minutes

### SSL expiry inspector
- An hourly BullMQ sweep (`ssl-inspections` queue) inspects HTTPS monitors whose `ssl_checked_at` is older than **12 h**. New monitors and URL changes are inspected within seconds.
- The handshake runs through the same SSRF guard as the poller and reads the certificate even when it is expired or untrusted. No HTTP request is sent.
- `days_remaining ≤ 14` opens one `SSL_EXPIRY` incident at `WARNING`; `≤ 3` escalates **the same incident** to `CRITICAL`; a renewed certificate resolves it. A monitor can have an open outage and an open SSL incident at the same time.
- **Dedup:** later polls only refresh the incident summary. A push goes out at most once per `(monitor, tier, certificate)`, guarded by Postgres (one open incident per monitor and kind) and a Redis once-key `alert:ssl:{monitorId}:{tier}:{validTo}`.

### Sending a signed webhook
```bash
SECRET=...    # from GET /api/v1/monitors/:id/webhook
MONITOR=...   # the monitor id
BODY='{"event":"deploy.finished","status":"fail","message":"rollback triggered"}'
T=$(date +%s)
SIG=$(printf '%s.%s' "$T" "$BODY" | openssl dgst -sha256 -hmac "$SECRET" -hex | sed 's/^.* //')
curl -X POST http://localhost:4000/api/v1/webhooks/ci_cd \
  -H 'content-type: application/json' \
  -H "x-pulseops-monitor: $MONITOR" \
  -H "x-pulseops-signature: t=$T,v1=$SIG" \
  -d "$BODY"
```
Requests older than 5 minutes, reused signatures and tampered bodies get `401`.

---

## Testing

```bash
pnpm -r typecheck                                     # tsc --noEmit, strict, all packages
pnpm -r lint                                          # ESLint 10: type-aware for api/shared, Expo + React Compiler rules for mobile
pnpm -r test                                          # PGlite (in-process Postgres) + in-memory Redis twins
TEST_REDIS_URL=redis://localhost:6379/15 pnpm -r test # also runs the Redis-backed counters and pub/sub
```

What the suites prove:
1. **Flap prevention:** one transient failure never opens an incident; 3 failures open exactly one; 2 successes resolve it.
2. **SSRF guard:** `127.0.0.1`, `localhost`, `169.254.169.254`, `10.0.0.5`, `file://`, encoded IPs (`2130706433`, `[::ffff:a9fe:a9fe]`), internal redirect hops and DNS rebinding are all blocked, for HTTP probes and TLS inspection alike.
3. **SSL alerts:** against a real TLS handshake (test-only self-signed certificate): 15 days is quiet; 14 opens one WARNING; repeated polls don't re-page; 3 escalates once; renewal resolves; racing sweeps page once.
4. **Push:** batches of 100, category → channel/priority mapping, `DeviceNotRegistered` pruning, no throw when Expo is down, log-only mode.
5. **Webhooks:** a valid HMAC-SHA256 signature passes; a tampered body, a stale timestamp or a replay returns `401`.
6. **Hardening:** per-user rate limits, request-id echo, and secrets redacted from logs.
7. **Real time and seed:** the SSE stream delivers a user's events and only theirs; the seed is reproducible and idempotent.

---

## Portfolio demo

A 60-second walkthrough (live polling, flap prevention, SSRF rejection, mobile incident alert) is scripted shot by shot in [`docs/DEMO_SCRIPT.md`](docs/DEMO_SCRIPT.md).

---

## License
MIT
