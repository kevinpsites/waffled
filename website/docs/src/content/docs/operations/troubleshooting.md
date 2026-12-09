---
title: Troubleshooting
description: Symptom → diagnosis → fix for common self-hosted Waffled issues.
---

Practical fixes for a self-hosted Waffled. Each entry is **symptom → diagnosis → fix**.

> **On Waffled for Mac?** The symptoms are the same, but the commands here are Docker's. On a
> Mac, `waffled-runtime doctor`, `status` and `logs` stand in for them, and **Settings… →
> Diagnostics → Show logs** opens the logs folder — see
> [When something is wrong](/install/mac/#when-something-is-wrong).

## Run `./waffled doctor` first

`./waffled doctor` is a deep, in-container health report (db, migrations, jobs,
calendar, storage, backup) and **exits non-zero when anything is degraded or down**.
It almost always tells you which component is unhappy before you start guessing. The
same data is in **Settings → System Health** and `GET /api/health` (admin). For a
quick liveness check without auth, `GET /healthz` (public: db ping + version).

Then dig into logs for the flagged service: `./waffled logs <svc>` (`postgres`, `api`,
`powersync`, `caddy`, `backup`).

## Quick index

| Symptom | Jump to |
|---|---|
| DB check down / can't connect | [Postgres unreachable](#postgres-unreachable) |
| "schema behind" / migrations pending | [Migrations pending](#migrations-pending) |
| Upgrade stuck on `waffled-migrate` / `lock timeout` | [Upgrade stuck on migrate](#upgrade-stuck-on-migrate) |
| All clients show an **Offline** banner | [PowerSync offline](#powersync-offline-banner) |
| One browser shows "Live sync is reconnecting" | [Live sync stalled](#live-sync-stalled-in-one-browser) |
| Calendars stale / sync failing / `push_failed` | [Calendar sync](#calendar-sync-failing-google-or-outlook) |
| A subscribed ICS feed shows an error or never updates | [Calendar feeds](#calendar-feed-ics-not-updating) |
| Photo/recipe uploads fail / storage degraded | [Media uploads failing](#media-uploads-failing) |
| Backup health degraded / stale | [Backups failing](#backups-failing-or-stale) |
| Can't reach the app / TLS errors | [Can't reach the app](#cant-reach-the-app--tls) |
| Locked out / forgot admin password | [Locked out](#locked-out--forgot-admin-password) |

---

### Postgres unreachable

**Symptom:** `./waffled doctor` db check is **down**; api won't start or 500s
everywhere; `/healthz` fails.

**Diagnose:** `./waffled logs postgres` and `./waffled status` — is the `postgres`
container up and **healthy**? Common causes: container still starting, out of disk,
or a bad shutdown.

**Fix:** wait for the health check to pass; if it's crash-looping, read the postgres
logs. `./waffled restart postgres` (then `api`, `powersync`). **Never** `docker volume
rm pgdata` — that destroys all data (see the never-wipe warning in the
[upgrading guide](/operations/upgrading/)). If the volume is genuinely corrupt, restore from a
backup (see [Backup & restore](/operations/backup/)).

### Migrations pending

**Symptom:** health report flags **"schema behind"** (applied migration count <
available count); new features missing or erroring after an upgrade.

**Diagnose:** `./waffled doctor` shows applied vs available migration counts.

**Fix:**

```bash
./waffled migrate      # re-run migrations (idempotent); or ./waffled up
```

Migrations normally auto-run on `up` via the one-shot `migrate` service; run
`./waffled migrate` directly if you only need to apply them without a full restart.

### Upgrade stuck on migrate

**Symptom:** `./waffled upgrade` (or `up`) sits on `waffled-migrate` for a long time, or
`migrate` exits with `lock timeout: … was not granted within 10000ms; gave up after 4 attempt(s)`
followed by a list of **Blocking sessions**.

**Diagnose:** a migration needs a table lock that another database session is holding,
usually the previous `api` or `powersync`, which keep running while `migrate` applies the new
schema. `./waffled logs migrate` shows the retries and each blocker's pid, user, application,
state and query.

**Fix:** stop the app services so nothing holds the tables, then bring the stack back up
(pass your `--override` file to `up` too if you use one):

```bash
docker stop waffled-api waffled-powersync
./waffled up        # migrate runs alone, then api and powersync start
```

If the blocker is something else, such as a `psql` session left inside a transaction, end it
or terminate it by pid with `select pg_terminate_backend(<pid>);`. On a very busy database you
can give each lock longer with `MIGRATE_LOCK_TIMEOUT=30s` in `infra/compose/.env` (`0` waits
indefinitely).

### PowerSync "Offline" banner

**Symptom:** **every** client (iOS + kiosk web) shows an **Offline** banner; logs
show `PSYNC_S2101` signature failures.

**Diagnose:** on an older or manually managed install, `POWERSYNC_JWT_PRIVATE_KEY`
may be empty in `infra/compose/.env`. Older api versions generated a fresh signing key
on every restart, causing PowerSync to reject api-issued JWTs (`PSYNC_S2101`). Check
`./waffled logs powersync` for the signature error.

**Fix:** run the installer again; it fills a missing key without rotating an existing one:

```bash
./waffled up
```

If you manage Compose without `./waffled`, generate a stable RSA-2048 private key and
set its base64-encoded PEM as `POWERSYNC_JWT_PRIVATE_KEY`. Do not rotate it casually.
Then restart PowerSync to re-validate:

```bash
./waffled restart powersync     # unstick waffled-powersync
```

**Also check `POWERSYNC_PUBLIC_URL`** — if it's set, it must be the address clients
actually use to reach PowerSync, and a stale value (an old LAN IP, or `localhost`)
shows up as clients that can't sync. On a home LAN, **clearing it** is the fix: Waffled
then derives the sync address from whatever address each device used to reach the
server. `./waffled up` and `./waffled upgrade` now clear it for you when it's one
Waffled generated (plain HTTP to `localhost` or a LAN IP on the sync port) — a sync
hostname you chose yourself is never touched. Keep it set only when PowerSync has its
own hostname/TLS, or set it to `off` if you run the API without PowerSync at all.

### Live sync stalled in one browser

**Symptom:** a **⟳ Live sync is reconnecting** strip across the top of the web app, and
**Settings → System Health → Live Sync (this browser)** reading **stalled**. Usually one
device, not all of them.

**Diagnose:** the sync engine in *that browser* is online and signed in but hasn't reached
a synced state for three minutes. Waffled is already restarting it on its own — reconnect,
then rebuild, then wipe and re-download this browser's local copy — so the usual answer is
to wait. Meanwhile the calendar reads straight from the server, so **the data on screen is
current**; only live push updates lag.

**Fix:** if it doesn't clear, use **⟳ Restart sync** on the Live Sync card, then **🧹 Reset
local copy** (offered while stalled; it's skipped automatically if unsent changes are still
queued). A reload also works.

If the **watchdog restarts** count keeps climbing, or *every* device is stalled rather than
one, the problem is the service, not the browser — see
[PowerSync "Offline" banner](#powersync-offline-banner) above and `./waffled logs powersync`.

### Calendar sync failing (Google or Outlook)

**Symptom:** calendars stale / not updating; health `calendar` degraded; jobs log
`push_failed` or `invalid_grant`.

**Diagnose:** the health `calendar` check counts stuck pushes by cause in
`failedPushByCause` and shows the newest provider error in `lastPushError`:

- **`auth`** (or calendars going stale) — an `invalid_grant` from Google means the
  stored refresh token was **expired or revoked**; the connected account's
  authorization is no longer valid.
- **`rejected`** — the provider refused that event's data (a 4xx such as Google's
  "Invalid start time."). The sign-in is fine; reconnecting won't fix it.
- **`other`** — a server or network error, or a failure from before causes were
  recorded. These retry on every sync.

**Fix:** for `auth`, reconnect the account in **Settings → Calendars** (re-runs the
Google consent flow and stores a fresh token). For `rejected`, edit the event in
Waffled (which retries the push) and check `./waffled logs api` for the full error.

> **Heads-up on repeated failures:** if your Google OAuth app is still in
> **"Testing"** on the consent screen, Google **expires refresh tokens after 7
> days**, so sync will keep breaking weekly. Publish the OAuth consent screen (move
> it out of Testing) to stop this from recurring.

**Outlook / Microsoft 365** fails the same way but for different reasons: the Azure
**client secret has an expiry date** and sync stops dead when it lapses, and sign-in
errors carry an `AADSTS` code. See
[Outlook troubleshooting](/administration/outlook-calendar/#troubleshooting) for the
specific codes. Note Waffled rotates Microsoft refresh tokens automatically — there is
nothing to maintain there.

### Calendar feed (ICS) not updating

**Symptom:** a subscribed feed shows a ⚠ error, or its events never appear.

**Diagnose:** each feed row in **Settings → Calendars → Calendar feeds** shows its
last-synced time and the last error verbatim (an HTTP status from the publisher, or a
parse failure). One bad feed never blocks the others.

**Fix:** check the URL still resolves and is *published* (many calendar apps expire or
rotate a published link). Press the row's **↻** to retry immediately rather than waiting
for the 15-minute poll. Remember feed events are read-only: to change one, change it at
the source.

### Media uploads failing

**Symptom:** photo / recipe-image / chore-proof uploads fail; health `storage`
degraded; images 404 or won't save.

**Diagnose:** the `waffled_media` volume isn't writable, or `MEDIA_DIR` points
somewhere the api can't write. `./waffled logs api` will show the write error.

**Fix:** confirm the `waffled_media` volume is mounted and writable and that
`MEDIA_DIR` is correct; check host disk space. **Do not** delete or recreate
`waffled_media` — uploaded blobs live there and are irreplaceable.

### Backups failing or stale

**Symptom:** health **`backup`** line is **degraded** (last backup failed, or newest
success is older than ~48 h).

**Diagnose:** `./waffled logs backup`. Usual causes: out of disk space, or bad
`BACKUP_S3_*` credentials / endpoint when offsite copy is enabled.

**Fix:** free disk space, or fix the S3 creds/endpoint in `infra/compose/.env`, then
`./waffled up` to recreate the backup service. Run `./waffled backup` to confirm a manual
run succeeds. Full config in [Backup & restore](/operations/backup/).

### Can't reach the app / TLS

**Symptom:** browser can't connect, or TLS/certificate errors.

**Diagnose:** this is the **Caddy** layer. `./waffled logs caddy`.

**Fix:**

- **Local access is plain HTTP** on the mapped port — use `http://<host>:<port>`, not
  `https://`. Don't expect a valid cert locally.
- **For a real hostname:** set `CADDY_SITE_ADDRESS` to your domain in
  `infra/compose/.env` and enable the **443** port mapping so Caddy can serve HTTPS
  (and, for public domains, provision a cert). Then `./waffled up`.

### Locked out / forgot admin password

**Symptom:** no one can sign in as an admin.

**Fix (break-glass, from the host):**

```bash
./waffled admin reset-password        # reset a member's password
./waffled admin make-admin            # grant admin to a member
./waffled admin list-members          # see who exists
./waffled admin prune-sessions        # invalidate active sessions if needed
```

**On [Waffled for Mac](/install/mac/)**, the same commands are `waffled-runtime admin`:

```bash
R=/Applications/Waffled.app/Contents/Resources/runtime/bin/waffled-runtime
$R admin reset-password --email you@example.com
$R admin make-admin --email you@example.com
$R admin help                         # the full command list
```

Waffled doesn't have to be running: with the server stopped, the database is started for
the command and shut down again afterwards.

---

## Where to look, at a glance

| Tool | What it gives you |
|---|---|
| `./waffled doctor` | deep per-component health; non-zero exit when degraded/down |
| `./waffled status` | which services are up / healthy |
| `./waffled logs <svc>` | logs for `postgres` / `api` / `powersync` / `caddy` / `backup` |
| **Settings → System Health** | same report as `doctor`, in the UI |
| `GET /healthz` | public shallow check (db ping + version) |
| `GET /api/health` | admin deep report (per component) |

Tune log verbosity with `LOG_LEVEL` / `LOG_FORMAT` in `infra/compose/.env`. For
metrics/traces, `./waffled observability up` brings up local Grafana (optional
`observability` profile); set `OTEL_EXPORTER_OTLP_ENDPOINT` to export traces (off by
default).
