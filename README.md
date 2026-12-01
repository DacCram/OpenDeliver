# OpenDeliver

**OpenDeliver** is a self-hosted, cloud-deployable full-stack TypeScript web application pairing a modular Playwright workflow automation engine with a dark-mode Progressive Web App (PWA) frontend. It automates food-delivery checkout reviews, manages personal vouchers (**Voucher Vault**), reusable credential/pass resource pools, single-use code workflows, and persistent scheduled post-run cleanup jobs—pausing cleanly at checkout for human-in-the-loop Apple Pay handoff on an iPhone.

---

## Architecture Overview

- **`packages/shared` (`@opendeliver/shared`)**: TypeScript interfaces, Zod schemas, REST/SSE contracts, and deterministic basket/voucher pricing utilities (`calculatePricingBreakdown`, `detectTotalDrift`).
- **`apps/backend` (`@opendeliver/backend`)**: Fastify REST + SSE API, single-owner cookie authentication, Drizzle ORM persistence (SQLite default via `@libsql/client`, PostgreSQL via `DATABASE_URL`), persistent `JobScheduler`, `SessionContextService`, `IInboxClient`, `VoucherService`, `PluginRegistry`, externalized JSON selector maps, and `MockEngine`.
- **`apps/frontend` (`@opendeliver/frontend`)**: Standalone dark-mode React + Vite + Tailwind CSS PWA served statically by Fastify in production (`NODE_ENV=production`) on a single port (`PORT`, default `3000`).

---

## Local Development (`MOCK_MODE=true`)

Run the entire app safely without launching a real browser or hitting external sites:

1. **Install dependencies** (Node.js 22+ required):
   ```bash
   npm ci
   ```
2. **Configure environment**:
   ```bash
   cp .env.example .env
   ```
   Ensure `MOCK_MODE=true` in `.env` and set your own random `OWNER_ACCESS_SECRET` and `SESSION_SECRET`.
3. **Start backend and frontend dev servers**:
   ```bash
   npm run dev
   ```
   - Backend API: `http://localhost:3000` (`/healthz`, `/readyz`, `/api/*`)
   - Frontend PWA: `http://localhost:5173` (proxies `/api/*` to port `3000`)

---

## Live Adapter & `.env` Setup (`MOCK_MODE=false`)

To run live Playwright workflows against real targets:

1. Install Chromium and OS dependencies (if not using Docker):
   ```bash
   npx patchright install-deps chromium && npx patchright install chromium
   ```
2. Set `MOCK_MODE=false` in `.env` and configure:
   - `OWNER_ACCESS_SECRET` & `SESSION_SECRET`: Strong random values.
   - `COOKIE_SECURE=true` when serving behind HTTPS.
   - `DELIVERY_ALPHA_BASE_URL` / `DELIVERY_BETA_BASE_URL`: Target merchant URLs.
   - `PLAYWRIGHT_HEADLESS`, `PLAYWRIGHT_PROXY_URL`, `PROXY_URL_TEMPLATE` (supports `{sessionId}` for sticky per-run exit IPs), `STORAGE_STATE_DIR` (AES-256-GCM encrypted session state directory), `PLAYWRIGHT_LOCALE`, `PLAYWRIGHT_TIMEZONE`, `PLAYWRIGHT_TIMEOUT_MS`: Browser context defaults.
   - `INBOX_PROVIDER`: `mock`, `imap` (`IMAP_HOST`, `IMAP_PORT`, `IMAP_USER`, `IMAP_PASS`, `IMAP_OTP_REGEX`), `webhook` (`INBOX_WEBHOOK_URL`, `INBOX_WEBHOOK_TOKEN`), or `rest-otp` (`OTP_API_BASE_URL`, `OTP_API_KEY`, `OTP_AUTH_HEADER`, request/poll/release methods and paths, JSON paths such as `sms.0.code`, `OTP_CODE_REGEX`).
   - `EMAIL_ALIAS_PROVIDER`: `duckduckgo` (`DDG_EMAIL_TOKEN`), `static` (`EMAIL_CATCHALL_DOMAIN`), or `mock`. IMAP polling filters by the generated alias in `To` or `Delivered-To` headers.
   - `PROXY_SAVE_BANDWIDTH` and `PROXY_BLOCKED_RESOURCE_TYPES`: when a proxy is configured, heavy resource types and tracker requests are aborted while payment, QR, and challenge flows remain allow-listed.
   - `DATABASE_URL`: `file:./data/opendeliver.db` for SQLite or `postgres://...` for PostgreSQL.

---

## External JSON Selector Maps & Codegen

DOM selectors are isolated from TypeScript adapter logic in `apps/backend/selectors/*.selectors.json` and validated at load time with Zod (`apps/backend/src/adapters/selector-loader.ts`).

To update selectors when a merchant UI changes:
1. Run `npm run codegen -- https://your-target-url.example` to launch Patchright codegen interactively.
2. Update the corresponding JSON file (e.g., `apps/backend/selectors/delivery-alpha.selectors.json`) without modifying adapter orchestration code.
3. Restart the backend (or rebuild the container).

---

## Adding Custom Vouchers & New Modules

### Personal Voucher Vault
- Open the **Voucher Vault** tab in the PWA (or call `POST /api/vouchers`) to store personal promo codes with merchant tags (`delivery-alpha`, `delivery-beta`, or `all`), discount type (`fixed` or `percentage`), minimum spend, max cap, and expiry notes.
- During any order run, select **Vault / Custom** mode to apply a saved voucher or enter an inline code.

### Adding a New Merchant Adapter or Module
1. Create a new selector map in `apps/backend/selectors/<module-id>.selectors.json`.
2. Implement `IMerchantAdapter` (`apps/backend/src/adapters/merchant-adapter.ts`) for order workflows, or define a `resource-pool` / `code-workflow` handler.
3. Register the module in `PluginRegistry` during backend startup so it appears automatically in the Dashboard, cooldown scheduler, and API.

---

## Running Tests & Verification

```bash
# Run all Vitest suites (@opendeliver/shared and @opendeliver/backend)
npm run test

# Typecheck all workspaces
npm run typecheck

# Lint all workspaces
npm run lint

# Build shared, frontend, and backend
npm run build
```

---

## Docker Compose

Run OpenDeliver in a single persistent container with SQLite stored on a named Docker volume (`/data`):

```bash
docker compose up --build -d
```

- Exposes `http://localhost:3000`
- Mounts `opendeliver_data:/data` (`DATABASE_URL=file:/data/opendeliver.db`)
- Defaults to `MOCK_MODE=true`; override via `.env` or environment variables
- Includes `/healthz` healthcheck and `20s` graceful shutdown window (`stop_grace_period: 20s`)

---

### Settings, Adapter Overrides & Diagnostics
- Open the **Settings** tab in the PWA to:
  - Run 1-click **System & Provider Diagnostics** (Browser & Proxy exit IP check, IMAP login/mailbox check, REST OTP endpoint reachability) with masked config indicators.
  - Rename adapter display labels, set target base URLs, edit/validate JSON selector overrides inline, import/export JSON selector maps, or reset to disk defaults without restarting the server.

### Human-in-the-Loop Live Browser View
- Inside **Order Review**, expand **Live Browser View** at any time (or automatically when a challenge/verification screen pauses the run) to tap/click coordinates, type text, press keys (`Enter`, `Tab`, `Esc`), scroll, and click **Resume Automation**.

---

## Cloud Deployment (Persistent Containers)

OpenDeliver requires a persistent container runtime with at least **2 GB RAM** (to run Patchright Chromium reliably) and a `/data` volume for SQLite + encrypted `storageState` files. **Do not deploy to serverless/stateless functions.**

### Oracle Cloud Always Free Deployment Guide

Target host: Oracle Cloud Always Free Ampere A1, Ubuntu ARM64, 2 OCPUs, 12 GB RAM.

1. Create the ARM64 Ubuntu VM and clone this repository on it.
2. Run the idempotent bootstrap script from the repository root:

   ```bash
   bash deploy/oracle/setup-ubuntu.sh
   ```

   The script installs Docker and the Compose plugin, creates a 2 GB swapfile, prepares `/data` for UID 1000, and opens UFW ports 80/443 for the Caddy profile. Also allow TCP 80 and 443 in the Oracle security list or network security group when using Caddy.
3. Create `.env` from `.env.example` and set production values. Keep real secrets only in `.env` on the VM.

   ```bash
   cp .env.example .env
   nano .env
   ```

4. Get a DuckDuckGo Email Protection token:
   - Sign in to DuckDuckGo Email Protection in a desktop browser.
   - Open DevTools, go to the Network tab, and generate or refresh an email address in the DuckDuckGo UI.
   - Find the request to `quack.duckduckgo.com/api/email/addresses` and copy only the bearer token value into `DDG_EMAIL_TOKEN` in `.env`. Do not commit the token.
   - Set `EMAIL_ALIAS_PROVIDER=duckduckgo` and configure the IMAP inbox that receives forwarded `@duck.com` mail.
5. Choose one zero-cost HTTPS route:
   - Caddy with a free hostname: point a DuckDNS hostname or an `<ip>.sslip.io` hostname at the VM, set `PUBLIC_DOMAIN` in `.env`, then run:

     ```bash
     docker compose -f deploy/oracle/docker-compose.oracle.yml --profile caddy up -d --build
     ```

   - Cloudflare Tunnel with no open inbound ports: create a tunnel whose public hostname routes to `http://opendeliver:3000`, set `CLOUDFLARE_TUNNEL_TOKEN` in `.env`, then run:

     ```bash
     docker compose -f deploy/oracle/docker-compose.oracle.yml --profile tunnel up -d --build
     ```

6. Verify the deployment:

   ```bash
   docker compose -f deploy/oracle/docker-compose.oracle.yml ps
   docker compose -f deploy/oracle/docker-compose.oracle.yml logs -f opendeliver
   curl -fsS https://$PUBLIC_DOMAIN/healthz
   ```

7. Install the PWA on iPhone: open the HTTPS URL in Safari, sign in, tap Share, then tap Add to Home Screen. HTTPS is required for the installable PWA and secure cookies.

Generic REST OTP and proxy templates are documented with placeholder values in `.env.example`. For a JSON Bearer-auth OTP API, set `OTP_AUTH_HEADER=Authorization: Bearer {apiKey}`, `OTP_ID_JSON_PATH=data.id`, `OTP_PHONE_JSON_PATH=data.phone`, and `OTP_CODE_JSON_PATH=sms.0.code`. For sticky residential proxy sessions, set `PROXY_URL_TEMPLATE` with a `{sessionId}` placeholder and keep `PROXY_SAVE_BANDWIDTH` enabled unless a target site breaks.

### Fly.io
Configured via `fly.toml` (`2gb` VM, `DATA_DIR=/data`, `/data` volume mount):
```bash
fly launch --no-deploy
fly volumes create opendeliver_data --size 1 --region lhr
fly secrets set OWNER_ACCESS_SECRET="..." SESSION_SECRET="..."
fly deploy
```

### Railway
Configured via `railway.json`:
1. Create a new project from your GitHub repo (uses `Dockerfile`).
2. Attach a persistent **Volume** mounted at `/data`.
3. Set `DATA_DIR=/data`, `COOKIE_SECURE=true`, `MOCK_MODE=false`, `OWNER_ACCESS_SECRET`, and `SESSION_SECRET` in Variables, and ensure at least **2 GB** memory is allocated.
fly secrets set OWNER_ACCESS_SECRET="your-random-secret" SESSION_SECRET="your-random-hex" MOCK_MODE="false"
fly deploy
```

### Render
Configured via `render.yaml` (Docker `web` service with persistent disk at `/data` and `/healthz` probe):
1. Connect your repository in the Render Dashboard as a **Blueprint**.
2. Provide secret values (`OWNER_ACCESS_SECRET`, `SESSION_SECRET`, and optional inbox credentials) when prompted.

### Railway
Configured via `railway.json` (`DOCKERFILE` builder, `/healthz` check, `ON_FAILURE` restart policy):
1. Create a new Railway service from your repository.
2. Attach a persistent volume mounted at `/data`.
3. Set `OWNER_ACCESS_SECRET`, `SESSION_SECRET`, `DATABASE_URL=file:/data/opendeliver.db`, `COOKIE_SECURE=true`, and `MOCK_MODE=false` (or `true` for dry runs).
