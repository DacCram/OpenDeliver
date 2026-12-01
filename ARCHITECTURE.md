# OpenDeliver Architecture

## 1. System Overview

**OpenDeliver** is a self-hosted, cloud-deployable full-stack TypeScript web application pairing a modular Playwright workflow automation engine with a standalone dark-mode Progressive Web App (PWA) frontend. It manages automated food-delivery checkout reviews, personal vouchers (Voucher Vault), reusable credential/pass resource pools, single-use code workflows, and persistent scheduled post-run cleanup jobs—pausing cleanly at checkout for human-in-the-loop Apple Pay handoff on an iPhone.

```
┌────────────────────────────────────────────────────────────────────────────┐
│                        Single Container / Single Port                      │
│  ┌──────────────────────────┐        ┌──────────────────────────────────┐  │
│  │   React + Vite + Tailwind│  REST  │       Fastify API Server         │  │
│  │   Dark-Mode PWA Bundle   │◄──────►│  - Single-Owner Auth (Cookie)    │  │
│  │   (served via @fastify/  │  SSE   │  - SSE Log & State Streamer      │  │
│  │    static in production) │        │  - Persistent JobScheduler       │  │
│  └──────────────────────────┘        │  - PluginRegistry & VoucherSvc   │  │
│                                      └───────────────┬──────────────────┘  │
│                                                      │                     │
│                          ┌───────────────────────────┴──────────────────┐  │
│                          ▼                                              ▼  │
│         ┌────────────────────────────────┐            ┌─────────────────┐  │
│         │   WorkflowOrchestrator         │            │  Drizzle ORM    │  │
│         │  - MOCK_MODE=true  -> MockEngine│            │  - SQLite (libsql│ │
│         │  - MOCK_MODE=false -> Live     │            │    default)     │  │
│         │    SessionContextService +     │            │  - PostgreSQL   │  │
│         │    IMerchantAdapter + JSON     │            │    (via DB_URL) │  │
│         │    selectors                   │            └─────────────────┘  │
│         └────────────────┬───────────────┘                                 │
│                          ▼                                                 │
│         ┌────────────────────────────────┐                                 │
│         │  browser-driver.ts (ONLY file  │                                 │
│         │  importing playwright-core)    │                                 │
│         └────────────────────────────────┘                                 │
└────────────────────────────────────────────────────────────────────────────┘
```

## 2. Monorepo Layout

- `packages/shared` (`@opendeliver/shared`): Single source of truth for TypeScript interfaces, Zod schemas, REST/SSE contracts, and deterministic basket/voucher pricing math (`calculatePricingBreakdown`, `detectTotalDrift`).
- `apps/backend` (`@opendeliver/backend`): Fastify REST + SSE API, single-owner authentication, Drizzle ORM persistence (SQLite & PostgreSQL), persistent `JobScheduler`, `SessionContextService`, `IInboxClient`, `VoucherService`, `PluginRegistry`, externalized JSON selector maps, `IMerchantAdapter` templates (`delivery-alpha`, `delivery-beta`), and the strictly isolated `MockEngine`.
- `apps/frontend` (`@opendeliver/frontend`): Standalone dark-mode React + Vite + Tailwind CSS PWA with mobile-first navigation, Module Dashboard, Order Review & Checkout screen (with Apple Pay QR handoff modal), Resource Pool & Inbox viewer, Code Workflows view, Voucher Vault CRUD, and Run History & Diagnostics.

## 3. Single-Port Production Serving

In development (`NODE_ENV=development`), Vite serves the frontend on port `5173` and proxies `/api/*` to the backend on port `3000`.
In production (`NODE_ENV=production`), `apps/backend` serves the compiled `apps/frontend/dist` bundle via `@fastify/static` with an SPA fallback to `index.html` for non-API/health GET requests. Cloud deployments expose only one container and one port (`PORT`, default `3000`).

## 4. Security & Single-Owner Authentication

- **Owner Secret Verification**: `POST /api/auth/login` compares the submitted secret against `OWNER_ACCESS_SECRET` using constant-time `crypto.timingSafeEqual` over SHA-256 digests.
- **Session Cookie**: Issues an HMAC-SHA256 signed session token stored in an `HttpOnly`, `SameSite=Lax`, `Path=/` cookie (`od_session`), marked `Secure` when `COOKIE_SECURE=true` or `NODE_ENV=production`.
- **Route Protection**: Every `/api/*` endpoint (except `/api/auth/login`, `/api/auth/logout`, `/api/auth/session`) enforces `requireOwnerAuth`. `/healthz` and `/readyz` remain public for container health probes.
- **Hardening**: `@fastify/helmet` security headers, strict `@fastify/cors` origin configuration, and `@fastify/rate-limit` on `/api/auth/login`.

## 5. Unified Workflow Plugin Registry

`PluginRegistry` registers strongly typed modules across three archetypes:
1. `order-workflow`: Full checkout review pipelines (`delivery-alpha`, `delivery-beta`). Supports session initialization, restaurant selection, basket & item modifier editing, cutlery toggle, voucher application (pool or custom Vault), total recheck, scheduled post-order cleanup, and Apple Pay handoff pause.
2. `resource-pool`: Stored user credentials, loyalty links, or passes (`loyalty-passes-pool`, `perk-accounts-pool`) with live stock counts, atomic database claim locking (`UPDATE ... WHERE id = ... AND status = 'available'`), and optional verification-code inbox viewer.
3. `code-workflow`: Automated workflows returning redeemable single-use promo codes (`promo-code-generator`) that can be copied or saved directly to the Voucher Vault.

## 6. Clean Provider & Driver Abstractions

- **Driver Isolation**: `patchright` is imported **only** inside `apps/backend/src/engine/browser-driver.ts`. Swapping to an alternative Playwright-compatible driver requires changing a single import line in that file.
- **`SessionContextService` & Sticky Proxy Sessions**: Lazily launches Chromium and provisions a fresh, isolated `BrowserContext` per run with configurable `PROXY_URL_TEMPLATE` (`{sessionId}` substituted with the run ID for sticky per-run exit IPs), viewport, locale, timezone, and user-agent. Tracks active contexts by `runId` and guarantees teardown on cancellation, completion, or `SIGTERM`/`SIGINT`.
- **Encrypted `storageState` Persistence**: `EncryptedStorageStateStore` encrypts each live run's authenticated `storageState` at rest (`AES-256-GCM` keyed via `scrypt` from `SESSION_SECRET`) inside `STORAGE_STATE_DIR`. Scheduled `post_order_cleanup` jobs reload the saved `storageState` and sticky proxy session later and delete the state file upon completion or cancellation.
- **`IInboxClient`**: Pluggable verification message/OTP extractor with `ImapInboxClient` (`imapflow` + configurable regex + per-alias `To`/`Delivered-To` filtering), `WebhookInboxClient`, `RestOtpClient` (fully `.env`-driven methods, auth header, JSON-path extraction, bounded backoff, and guaranteed release), and `MockInboxClient`.
- **`IEmailAliasProvider`**: Per-run verification address generator with `DuckDuckGoAliasProvider` (`@duck.com` forwarding into IMAP), `StaticAliasProvider` (catch-all domain), and `MockAliasProvider` (deterministic local aliases). The workflow orchestrator logs the generated alias in run telemetry and passes it to adapter onboarding.
- **Proxy Bandwidth Saver**: When a proxy is configured and `PROXY_SAVE_BANDWIDTH` is enabled, `SessionContextService` registers a context route handler that aborts configured heavy resource types and common tracker domains while allow-listing payment, QR, and challenge flows. Diagnostics expose blocked request counts and estimated bytes saved without exposing proxy credentials.
- **`IMerchantAdapter`, `JsonStepExecutor` & External JSON Selectors**: Site-specific URLs (from env) and DOM selectors (from `apps/backend/selectors/*.selectors.json`, validated with Zod) are strictly isolated per adapter and executed via `JsonStepExecutor`.
- **Live Apple Pay Capture**: `capturePaymentHandoff` waits for the payment modal/QR canvas selector, captures a cropped PNG encoded as a base64 data URI, and streams it to the frontend (`ApplePayHandoffModal`) with on-demand refresh (`POST /api/runs/:runId/apple-pay/refresh`).
- **Human-in-the-Loop Live Browser Viewport**: When a live run encounters `CHALLENGE_REQUIRED` or `AUTH_EXPIRED`, `WorkflowOrchestrator` pauses in `awaiting_manual_intervention` with the browser context kept alive so the operator can inspect JPEG frames (`GET /api/runs/:runId/viewport/frame`), forward clicks/typing/keys/scrolls (`POST /api/runs/:runId/viewport/action`), and click **Resume Automation** (`POST /api/runs/:runId/resume`).
- **DB-Backed Adapter & Selector Overrides**: `adapter_configs` stores runtime overrides (`displayName`, `baseUrl`, `enabled`, `selectorOverridesJson`) that merge on top of disk JSON defaults via `mergeSelectorOverrides` without restarting the server.
- **Provider Diagnostics & Unified `DATA_DIR`**: `DiagnosticsService` (`/api/diagnostics/*`) provides 1-click browser/proxy, IMAP, and REST OTP checks with strict secret masking. `DATA_DIR` unifies SQLite (`$DATA_DIR/opendeliver.db`) and encrypted state (`$DATA_DIR/states`) on a single `/data` cloud volume.

## 7. Decoupled `VoucherService` & Personal Voucher Vault

Every order run supports three voucher modes:
- `'none'`: No voucher applied.
- `'pool'`: Select an active promo from the adapter's configured promo pool.
- `'custom'`: Apply a user-owned code entered inline or chosen from the persistent **Voucher Vault** (SQLite/PostgreSQL CRUD with merchant tagging, discount type/value, minimum spend, max cap, and expiry notes).

Pricing math is computed deterministically in `@opendeliver/shared` (`calculatePricingBreakdown`) so backend, mock engine, and tests share identical calculations.

## 8. Persistence, Scheduler & SSE Telemetry

- **Dual-Dialect Drizzle ORM**: Uses `@libsql/client` + `drizzle-orm/libsql` for SQLite by default (`file:./data/opendeliver.db`), and `pg` + `drizzle-orm/node-postgres` when `DATABASE_URL` begins with `postgres://` or `postgresql://`. Idempotent SQL migrations run automatically at startup.
- **Persistent `JobScheduler`**: Backed by the `scheduled_jobs` table. Recovers pending `scheduled`, `retrying`, and interrupted `running` jobs on container restart, enforces module cooldowns (`cooldown_release`), executes `post_order_cleanup` hooks on countdown expiry or immediate trigger, retries with exponential backoff, and raises `alert_active` flags on failure for the UI.
- **SSE Live Stream**: `EventBroker` streams real-time `log`, `state`, and `ping` events over `/api/runs/:runId/events` while persisting logs to `run_logs` for replay.

## 9. `MOCK_MODE` Separation & Error Handling

- `MOCK_MODE=true` routes all workflow execution to `MockEngine`, which has zero imports of `browser-driver.ts` or `SessionContextService`. A visible banner is displayed across the PWA whenever `mockMode` is active.
- Structured `RunErrorCode` classification (`PLAYWRIGHT_TIMEOUT`, `CHALLENGE_REQUIRED`, `INVALID_VOUCHER`, `TOTAL_CHANGED`, `ADAPTER_SELECTOR_MISMATCH`, `AUTH_EXPIRED`, `INTERNAL_ERROR`) surfaces actionable recovery banners and safe `Cancel setup` paths in the UI.

## 10. Container Cloud Deployment

Targeted exclusively at persistent container runtimes (Docker, Fly.io, Render, Railway) capable of running Chromium and background workers:
- Multi-stage `Dockerfile` builds on `linux/arm64` and `linux/amd64`, installing Chromium with `npx patchright install-deps chromium` and `npx patchright install chromium`.
- Oracle Cloud Always Free bundle in `deploy/oracle/` provides a private Docker network, persistent `/data` volume, Caddy HTTPS with SSE-friendly `flush_interval -1`, or Cloudflare Tunnel HTTPS with no open inbound ports.
- Persistent volume mounted at `/data` for SQLite storage.
- `/healthz` and `/readyz` endpoints for readiness/liveness checks.
- `SIGTERM`/`SIGINT` handlers cleanly stop the scheduler, close active browser contexts, close Fastify, and close database connections.
