---
title: Environment variables
description: Every environment variable Waffled reads, what it does, and its default.
---

All configuration lives in **`infra/compose/.env`** (created from `.env.example` on first run).
Change a value, then `./waffled up` to apply it. Defaults below come from the compose file and
the api's config; "auto" means `./waffled` generates it for you when missing.

> **On Waffled for Mac** these settings live in `~/Library/Application Support/Waffled/config.env`,
> set from the app's **Settings…** or with `waffled-runtime config set KEY=VALUE`, and each
> change takes effect after a restart. Only some reach the server: the ones **Settings…**
> offers (the AI settings row, Advanced and Diagnostics), plus `GOOGLE_CALENDAR_SCOPES`,
> `MS_CALENDAR_SCOPES` and `TZ`. The secrets are generated into `config.env` for you; the
> database, ports, storage and sync address are set by the app itself; anything else in the
> file is ignored. See [Changing settings later](/install/mac/#changing-settings-later).

> **Secrets are generated for you.** `LOCAL_JWT_SECRET`, `TOKEN_ENCRYPTION_KEY`,
> `POWERSYNC_JWT_PRIVATE_KEY`, and `POSTGRES_PASSWORD` are auto-filled when missing (if
> `openssl` is present). Existing values are preserved.

## Core / required

| Variable | Purpose | Default |
|---|---|---|
| `POSTGRES_USER` | Database user | set in `.env` |
| `POSTGRES_PASSWORD` | Database password | auto |
| `POSTGRES_DB` | Database name | set in `.env` |
| `POSTGRES_PORT` | Loopback-only host port for local Postgres tools | `5432` |
| `MIGRATE_LOCK_TIMEOUT` | How long a migration waits for a table lock before retrying; milliseconds or a duration like `30s`, `0` waits indefinitely. See [Upgrade stuck on migrate](/operations/troubleshooting/#upgrade-stuck-on-migrate) | `10s` |
| `DATABASE_URL` | Built by compose (`postgres://…@postgres:5432/…`) for api/migrate/backup | derived |
| `LOCAL_JWT_SECRET` | HS256 secret for built-in auth + dev tokens | auto |
| `TOKEN_ENCRYPTION_KEY` | AES key that encrypts Google **and** OIDC secrets at rest | auto |
| `POWERSYNC_JWT_PRIVATE_KEY` | Stable RS256 key that signs PowerSync tokens | auto |
| `POWERSYNC_JWT_KID` | Key ID for the PowerSync signing key | `waffled-powersync-1` |
| `HTTP_PORT` / `API_PORT` / `POWERSYNC_PORT` | Host ports (Caddy / loopback API diagnostics / Caddy-fronted sync) | `8080` / `3000` / `8090` |
| `HOST` | Interface the api process binds. Leave unset under Compose (Docker's private network isolates it); the native/desktop runtime sets `127.0.0.1` to pin the API to loopback | unset (all interfaces) |
| `NODE_ENV` | Node environment | `production` |

Production startup refuses missing or malformed required secrets. Run `./waffled up` instead of
calling Compose directly so newly required values can be generated before validation.

## URLs & access (set by `./waffled setup`)

| Variable | Purpose | Default |
|---|---|---|
| `POWERSYNC_PUBLIC_URL` | The sync URL clients connect to. **Leave empty on a LAN** — Waffled derives it from the address each device used. Set it only when PowerSync has its own public hostname/TLS, or to `off` when you run the API without PowerSync at all (clients then stay on REST instead of retrying an endpoint that isn't there) | empty (derived) |
| `PUBLIC_BASE_URL` | Public origin for OIDC + Google redirect URLs; empty = derived from request | empty |
| `CADDY_SITE_ADDRESS` | `:80` (plain HTTP) or a hostname (triggers Caddy auto-TLS) | `:80` |
| `POWERSYNC_CADDY_ADDRESS` | Caddy's dedicated sync listener (`./waffled setup` manages it) | `:8090` |

See [Reverse proxy & TLS](/install/reverse-proxy/) for the full remote-access story. On a
Mac, `PUBLIC_BASE_URL` is **Settings… → Advanced → Sign-in return address**; the app sets the
other three itself.

## Auth & sessions

| Variable | Purpose | Default |
|---|---|---|
| `ACCESS_TOKEN_TTL_SECONDS` | Access-token lifetime | `3600` (1h) |
| `REFRESH_TOKEN_TTL_DAYS` | Refresh-token lifetime | `60` |
| `AUTH_FORCE_PASSWORD` | Break-glass: allow password sign-in even in SSO-only mode (`=1`) | unset |
| `OIDC_NATIVE_REDIRECT_URI` | Exact native-app callback accepted by the OIDC redirect allowlist | `waffled://auth/callback` |
| `LOCAL_JWT_ISSUER` / `LOCAL_JWT_AUDIENCE` | Local JWT issuer / audience | `waffled-local` / `waffled-api` |
| `HOUSEHOLD_CLAIM` | Token claim carrying the household id | `https://waffled.app/household_id` |
| `KIOSK_PIN_MAX_ATTEMPTS` | Kiosk PIN attempts before lockout | `5` |
| `KIOSK_PIN_LOCKOUT_SECONDS` | Kiosk PIN lockout window | `30` |

On a Mac, `ACCESS_TOKEN_TTL_SECONDS`, `REFRESH_TOKEN_TTL_DAYS`, `AUTH_FORCE_PASSWORD` and
`OIDC_NATIVE_REDIRECT_URI` are on **Settings… → Advanced → Sessions and sign-in**; the
`KIOSK_PIN_*`, `LOCAL_JWT_*` and `HOUSEHOLD_CLAIM` rows aren't passed on, so a Mac keeps
their defaults.

**OIDC/SSO is configured in-app** (Settings → Login & security), *not* via env — the encrypted
client secret lives in the database. See [Authentication & SSO](/administration/authentication/).

### Rate limits

Each is a request count per built-in window, per caller address unless noted; the windows
are fixed. Over a limit the api answers **429** with `Retry-After`.

| Variable | Limits | Default |
|---|---|---|
| `RATE_LIMIT_SETUP_MAX` | First-time setup, per hour | `5` |
| `RATE_LIMIT_LOGIN_ACCOUNT_MAX` | Sign-ins per account email, per 15 min | `10` |
| `RATE_LIMIT_LOGIN_IP_MAX` | Sign-ins per address, per 15 min | `50` |
| `RATE_LIMIT_OIDC_START_MAX` | SSO starts, per 5 min | `30` |
| `RATE_LIMIT_OIDC_EXCHANGE_MAX` | SSO returns, per 5 min | `20` |
| `RATE_LIMIT_REFRESH_MAX` | Session refreshes, per 5 min | `60` |
| `RATE_LIMIT_KIOSK_PAIR_MAX` | Kiosk pairing, per 10 min | `10` |
| `RATE_LIMIT_KIOSK_TOKEN_MAX` | Kiosk sign-ins, per 10 min | `30` |
| `RATE_LIMIT_MEDIA_MAX` | Photo uploads, per minute | `30` |
| `RATE_LIMIT_BITE_PAIR_MAX` | Waffled Bite pairing, per 10 min | `10` |
| `RATE_LIMIT_BITE_TOKEN_MAX` | Waffled Bite sign-ins, per 10 min | `30` |
| `RATE_LIMIT_ACCOUNT_CREDENTIAL_MAX` | Password and email changes in My Account (both check your current password), per 15 min | `10` |
| `RATE_LIMIT_OAUTH_REGISTER_MAX` | AI connector registrations, per 10 min | `30` |
| `RATE_LIMIT_OAUTH_TOKEN_MAX` | AI connector token requests per connector and address, per 10 min | `30` |
| `RATE_LIMIT_OAUTH_TOKEN_IP_MAX` | AI connector token requests per address, per 10 min | `300` |
| `RATE_LIMIT_MCP_CALL_MAX` | MCP tool calls per API key, connected app or signed-in member, per minute | `120` |

On a Mac the first nine are on **Settings… → Advanced → Rate limits**; the four AI-connector
limits aren't in Settings yet, but the api reads them when you add them to `config.env` by hand.

### Auth0 mode (optional, advanced)

Setting `AUTH0_DOMAIN` switches the whole app from local HS256 to Auth0 RS256 validation. Most
self-hosters never touch these (built-in auth + in-app OIDC covers SSO).

| Variable | Default |
|---|---|
| `AUTH0_DOMAIN` | unset (→ local mode) |
| `AUTH0_AUDIENCE` | unset |
| `AUTH0_ISSUER` | derived `https://$DOMAIN/` |
| `AUTH0_JWKS_URI` | derived `.well-known/jwks.json` |

## AI providers (optional)

Set any subset; choose the active provider/model **per household** in Settings → AI & Capture.
Keys never leave the server. See [AI providers](/administration/ai-providers/). On a Mac, the
keys and addresses are the **AI settings** row on **Settings… → Basic**, and the models and
timeout are on **Advanced → AI model and limits**; `CAPTURE_TIMEOUT_MS` isn't passed on.

| Variable | Purpose | Default |
|---|---|---|
| `ANTHROPIC_API_KEY` | Anthropic (Claude) key | null |
| `ANTHROPIC_MODEL` | Anthropic model | `claude-haiku-4-5-20251001` |
| `OPENAI_API_KEY` | OpenAI key | null |
| `OPENAI_MODEL` | OpenAI model | `gpt-4o-mini` |
| `OPENAI_BASE_URL` | OpenAI-compatible endpoint (LM Studio / llama.cpp / vLLM) | `https://api.openai.com/v1` |
| `OLLAMA_HOST` | Local Ollama host | null |
| `OLLAMA_MODEL` | Ollama model | `llama3.1` |
| `AI_TIMEOUT_MS` / `CAPTURE_TIMEOUT_MS` | AI request timeout | `30000` |

## Google Calendar (optional)

Independent of login. See [Google Calendar](/administration/google-calendar/) and
[Outlook / Microsoft 365](/administration/outlook-calendar/).

| Variable | Purpose | Default |
|---|---|---|
| `GOOGLE_CLIENT_ID` | OAuth client id | null |
| `GOOGLE_CLIENT_SECRET` | OAuth client secret | null |
| `GOOGLE_CALENDAR_REDIRECT_URI` | Registered redirect (`…/auth/google/calendar/callback`) | `http://localhost:8080/auth/google/calendar/callback` |
| `GOOGLE_CALENDAR_SCOPES` | OAuth scopes | `openid email …/auth/calendar` |
| `MS_CLIENT_ID` | Azure app (client) id | null |
| `MS_CLIENT_SECRET` | Azure client secret | null |
| `MS_CALENDAR_REDIRECT_URI` | Registered redirect (`…/auth/microsoft/calendar/callback`) | null |
| `MS_CALENDAR_SCOPES` | Microsoft Graph scopes | `openid email offline_access User.Read Calendars.ReadWrite` |
| `CALENDAR_SYNC_INTERVAL_MS` | Inbound sync poll interval (Google + Outlook) | `300000` (5m) |
| `ICS_SYNC_INTERVAL_MS` | Calendar-feed (ICS) refresh interval; `0` disables | `900000` (15m) |

On a Mac, the client IDs, secrets and redirects are on **Settings… → Advanced → Calendar
sync**, and the two `*_SCOPES` go in with `waffled-runtime config set`.
`CALENDAR_SYNC_INTERVAL_MS` and `ICS_SYNC_INTERVAL_MS` aren't passed on, so a Mac syncs on
the defaults.

## Media / storage

| Variable | Purpose | Default |
|---|---|---|
| `STORAGE_DRIVER` | Blob storage backend | `local` |
| `MEDIA_DIR` | Where the api writes blobs (the `waffled_media` volume) | `/data/media` |
| `MEDIA_BASE_URL` | Public path Caddy serves blobs at | `/media` |

## Backups & S3

Full guide: [Backup & restore](/operations/backup/). Docker installs only, apart from `TZ` —
Waffled for Mac ignores the `BACKUP_*` rows. It has its own nightly backup (time and how many
to keep on **Settings… → Basic**), into `backups/` in Waffled's folder, with no S3 upload.
See [Backups](/install/mac/#backups).

| Variable | Purpose | Default |
|---|---|---|
| `BACKUP_ENABLED` | Lets health expect a recent backup (set `false` only if you remove the service) | `true` |
| `BACKUP_TIME` | Daily HH:MM (container TZ) | `02:00` |
| `TZ` | Container timezone | `UTC` |
| `BACKUP_ON_START` | Also back up right after start | `false` |
| `BACKUP_RETENTION_DAYS` | Prune local dumps older than this | `14` |
| `BACKUP_INCLUDE_MEDIA` | Also tar the media dir | `false` |
| `BACKUP_HOST_PATH` | Write dumps to a host folder instead of the volume | volume |
| `BACKUP_S3_BUCKET` | e.g. `s3://my-bucket/waffled`; empty = local-only | empty |
| `BACKUP_S3_ENDPOINT` | Set for B2 / R2 / MinIO; empty = AWS | empty |
| `BACKUP_S3_SSE` | Server-side encryption for uploads: `AES256`, `aws:kms`, or `none`. Empty means `AES256` on AWS and off on other endpoints, since not every S3-compatible service accepts it | empty |
| `BACKUP_S3_ACCESS_KEY_ID` / `BACKUP_S3_SECRET_ACCESS_KEY` | S3 credentials | empty |
| `BACKUP_S3_REGION` | S3 region | `us-east-1` |

## Image tags / versioning

| Variable | Purpose | Default |
|---|---|---|
| `WAFFLED_VERSION` | The single version knob — resolves all three GHCR tags | current release |
| `WAFFLED_API_IMAGE` / `WAFFLED_CADDY_IMAGE` / `WAFFLED_BACKUP_IMAGE` | Explicit image overrides (win over `WAFFLED_VERSION`) | GHCR `:${WAFFLED_VERSION}` |
| `GIT_SHA` / `BUILD_TIME` | Build provenance (set by `./waffled`) | `dev` / empty |

## Update notifier

| Variable | Purpose | Default |
|---|---|---|
| `UPDATE_CHECK_ENABLED` | In-app "update available" check (`false` = no outbound call) | `true` |
| `UPDATE_CHECK_REPO` | GitHub repo to check | `kevinpsites/waffled` |

Docker installs only — Waffled for Mac turns this check off and ignores both; the app's own
**Check for updates…** replaces it. See [Updating](/install/mac/#updating).

## Observability (optional, off by default)

Bring up with `./waffled observability up`. See [System health](/administration/system-health/).
Docker installs only — Waffled for Mac doesn't include OpenTelemetry yet, and ignores the
`OTEL_*`, Grafana and OTLP rows. `LOG_FORMAT` and `LOG_LEVEL` do work there, on
**Settings… → Diagnostics**.

| Variable | Purpose | Default |
|---|---|---|
| `OTEL_EXPORTER_OTLP_ENDPOINT` | OTLP backend; empty = OTEL disabled | empty |
| `OTEL_EXPORTER_OTLP_PROTOCOL` | OTLP protocol | `http/protobuf` |
| `OTEL_SERVICE_NAME` | Service name in traces | `waffled-api` |
| `OTEL_SDK_DISABLED` | Kill switch | unset |
| `LOG_FORMAT` | `json` or `pretty` | `json` |
| `LOG_LEVEL` | Log verbosity | `info` |
| `GRAFANA_PORT` / `OTLP_GRPC_PORT` / `OTLP_HTTP_PORT` | lgtm host ports | `3001` / `4317` / `4318` |

## Background jobs & external APIs

| Variable | Purpose | Default |
|---|---|---|
| `EXPANSION_INTERVAL_MS` | Recurring-event / meal expansion job | `21600000` (6h) |
| `CHORE_PROOF_CLEANUP_INTERVAL_MS` | Chore-proof media cleanup | `86400000` (24h) |
| `OFF_API_BASE` | Open Food Facts base URL | `https://world.openfoodfacts.org` |
| `OFF_USER_AGENT` | Open Food Facts user agent | `Waffled-SelfHosted/1.0` |
| `OPEN_METEO_GEOCODE_URL` / `OPEN_METEO_FORECAST_URL` | Weather API endpoints | Open-Meteo defaults |
