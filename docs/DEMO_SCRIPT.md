# PulseOps — 60-Second Portfolio Demo Script

A screen recording: the phone (simulator or device) on the left, a terminal on the right. Every beat below was checked against a live run: API + worker against Docker, seeded data, `httpbin.org` targets.

## Before you hit record (≈ 3 min, off camera)

```bash
docker compose up -d --wait
pnpm --filter api db:migrate
pnpm --filter api db:seed --reset          # demo@pulseops.dev / pulseops-demo
pnpm --filter api dev                      # API + poller + SSL inspector
pnpm --filter mobile start                 # EXPO_PUBLIC_API_URL set in apps/mobile/.env
```

- Sign in on the phone as `demo@pulseops.dev`, land on the Dashboard and let a few live checks tick in.
- In the terminal, get a token and the API Gateway id ready:
  ```bash
  B=http://localhost:4000/api/v1
  TOKEN=$(curl -s -X POST $B/auth/login -H 'content-type: application/json' \
    -d '{"email":"demo@pulseops.dev","password":"pulseops-demo"}' | node -pe "JSON.parse(require('fs').readFileSync(0,'utf8')).token")
  ID=$(curl -s $B/monitors -H "authorization: Bearer $TOKEN" | node -pe "JSON.parse(require('fs').readFileSync(0,'utf8')).find(m=>m.name==='API Gateway').id")
  ```
- With a development build and `PUSH_PROVIDER=expo`, lock the phone before beat 4 so the push lands on the lock screen. Without push credentials, keep the app open: the in-app banner and incident card tell the same story, and the API log shows `module=push` lines with the categorized alert.
- **No backend at all?** Use demo mode: beats 1–4 work the same, using Console → Settings → *Simulate outage* instead of curl.

## The script

| Time | On screen | Say |
| :--- | :--- | :--- |
| **0:00–0:10** | **Live polling.** Dashboard: four seeded monitors with 24h uptime and sparklines. A new beat appears on the API Gateway strip every 30s. Tap into API Gateway: p50/p95 chart, certificate row "Let's Encrypt · expires in N days". | "PulseOps polls my services from a BullMQ worker, with the latency, uptime and certificate state of each one streaming to the phone over SSE." |
| **0:10–0:25** | **Flap prevention.** Terminal: point API Gateway at a failing endpoint and force three checks:<br>`curl -s -X PATCH $B/monitors/$ID -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{"url":"https://httpbin.org/status/503"}'`<br>`curl -s -X POST $B/monitors/$ID/trigger -H "authorization: Bearer $TOKEN"` ×3<br>The phone goes **UP → DEGRADED → DEGRADED → DOWN**. | "One 503 isn't an outage. The first failure only marks it degraded, and no one gets paged. Only the third consecutive failure opens an incident, and a Redis cooldown stops a flapping service from paging twice." |
| **0:25–0:40** | **Mobile incident alert.** A CRITICAL push (or the in-app banner) reads "API Gateway is down". Tap it: it deep-links into the incident timeline (`CHECK_FAILED ×3 → OPENED → NOTIFIED`). Tap **Acknowledge**. | "That's the only alert I get: categorized as critical, routed to a high-priority Android channel, and it opens straight on the incident. Acknowledging it is one tap." |
| **0:40–0:50** | **Recovery.** Terminal: PATCH the URL back to `https://httpbin.org/status/200` and trigger twice. The incident flips to **RESOLVED** with its duration; a silent RESOLVED push arrives. | "Two clean checks resolve it automatically, with the downtime recorded." |
| **0:50–1:00** | **SSRF rejection.** Dashboard → **+ Add monitor** → URL `http://169.254.169.254/latest/meta-data` → Save. The URL field shows the error. In the terminal, the same thing against the API returns `400 TARGET_BLOCKED`:<br>`curl -s -X POST $B/monitors -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{"name":"meta","url":"http://169.254.169.254/latest/meta-data"}'` | "And it can't be turned against my own network. Every DNS answer, redirect hop and TLS handshake is checked, so cloud metadata, localhost and private ranges are rejected before a socket opens." |

**Closing card (optional, 2s):** "Fastify · BullMQ · Postgres · Expo — 200+ tests, strict TypeScript, zero `any`."

## Expected terminal output (from a rehearsal run)

```text
check 1: 503 false -> DEGRADED
check 2: 503 false -> DEGRADED
check 3: 503 false -> DOWN
incident: AVAILABILITY CRITICAL OPEN HTTP 503 — 3 consecutive failures | CHECK_FAILED,CHECK_FAILED,CHECK_FAILED,OPENED,NOTIFIED
after recovery: RESOLVED
{"error":{"code":"TARGET_BLOCKED","message":"169.254.169.254 is a private, loopback or link-local address. PulseOps only probes public addresses."}}
```

## Reset between takes

```bash
pnpm --filter api db:seed --reset
```
The seed is deterministic, so every take starts with the same 24h history. `--reset` recreates the demo account, so the phone's session expires: sign in again and re-run the `TOKEN`/`ID` lines.
