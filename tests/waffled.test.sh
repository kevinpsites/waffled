#!/usr/bin/env bash
# Tests for the ./waffled CLI script. Plain bash, no framework.
#
#   bash tests/waffled.test.sh              # any bash
#   /bin/bash tests/waffled.test.sh         # macOS stock bash 3.2 — the compat target
#
# Every scenario runs in a CHILD bash (the same interpreter running this file), so
# `set -euo pipefail` inside ./waffled can't kill the runner and each test starts
# clean. The functions under test are loaded with `source ./waffled help` — the help
# branch prints usage and falls through, leaving all functions defined. A test passes
# ONLY if its child prints PASS (a child killed by set -e/-u prints nothing => fail).
#
# NOTE on bash versions: the wait_for_services regression ("requested[@]: unbound
# variable") only *reproduces* on bash < 4.4 (macOS /bin/bash is 3.2), because 4.4
# made empty-array expansion legal under `set -u`. On newer bash these tests still
# guard the sourcing, arg-filtering, re-exec, and ensure_env behavior.

set -u
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BASH_BIN="${BASH:-bash}"
fails=0
runs=0

t() { # t <name> <child-script>; child sees $WAFFLED and must print PASS to succeed
  local name="$1" script="$2" out
  runs=$((runs + 1))
  out="$(WAFFLED="$ROOT/waffled" "$BASH_BIN" -c "$script" 2>&1)" || true
  case "$out" in
    *PASS*) echo "ok - $name" ;;
    *)      echo "not ok - $name"
            printf '%s\n' "$out" | sed 's/^/    /'
            fails=$((fails + 1)) ;;
  esac
}

# --- 1. the script must PARSE under this bash (catches >3.2-only syntax) ------------
runs=$((runs + 1))
if "$BASH_BIN" -n "$ROOT/waffled"; then
  echo "ok - script parses under bash $("$BASH_BIN" -c 'echo "$BASH_VERSION"')"
else
  echo "not ok - script does not parse under this bash"; fails=$((fails + 1))
fi

# --- 2. wait_for_services with NO args must not crash (the v0.8.0 upgrade bug) ------
# Under set -u on bash < 4.4, expanding an empty array copy of "$@" aborts the whole
# script with "unbound variable" — right after `docker compose up -d` in up/upgrade.
t "wait_for_services (no args) survives set -u" '
  source "$WAFFLED" help >/dev/null 2>&1
  DC=(false)                      # no docker: every service simply reports not-ready
  WAFFLED_HEALTH_ATTEMPTS=1
  out="$( { wait_for_services || true; } 2>&1 )"
  case "$out" in
    *"unbound variable"*) echo "FAIL: $out" ;;
    *) echo "PASS" ;;
  esac
'

# --- 3. wait_for_services filters args: services kept, compose flags ignored --------
t "wait_for_services ignores non-service args" '
  source "$WAFFLED" help >/dev/null 2>&1
  DC=(false)
  WAFFLED_HEALTH_ATTEMPTS=1
  out="$( { wait_for_services --build api || true; } 2>&1 )"
  case "$out" in
    *"unbound variable"*) echo "FAIL: $out" ;;
    *) echo "PASS" ;;
  esac
'

# --- 4. upgrade re-execs the freshly pulled script -----------------------------------
# The repo fast-forward can replace ./waffled mid-run; the old in-memory copy must hand
# off to the new one (this is how 0.7.0 -> 0.8.0 broke: old ensure_env vs new compose).
t "maybe_reexec_upgrade hands off to the changed script (guard + args preserved)" '
  source "$WAFFLED" help >/dev/null 2>&1
  tmp="$(mktemp -d)"; trap "rm -rf \"$tmp\"" EXIT
  printf "%s\n" "old script body" > "$tmp/waffled"
  ROOT="$tmp"
  before="$(script_checksum)"
  printf "#!/bin/sh\necho \"REEXEC guard=\${WAFFLED_UPGRADE_REEXEC:-unset} args=\$*\"\n" > "$tmp/waffled"
  chmod +x "$tmp/waffled"
  out="$( "$BASH" -c "source \"$WAFFLED\" help >/dev/null 2>&1; ROOT=\"$tmp\"; maybe_reexec_upgrade \"$before\" --skip-backup" 2>&1 )"
  case "$out" in
    *"REEXEC guard=1 args=upgrade --skip-backup"*) echo "PASS" ;;
    *) echo "FAIL: unexpected handoff output: $out" ;;
  esac
'

# The deploy shape: `--override <file> upgrade` with no upgrade flags, so the overrides
# are the only args handed back — the empty-"$@" expansion 3.2 is picky about under set -u.
t "maybe_reexec_upgrade hands compose overrides back to the changed script" '
  source "$WAFFLED" help >/dev/null 2>&1
  tmp="$(mktemp -d)"; trap "rm -rf \"$tmp\"" EXIT
  printf "%s\n" "old script body" > "$tmp/waffled"
  ROOT="$tmp"
  before="$(script_checksum)"
  printf "%s\n" "#!/bin/sh" "for a in \"\$@\"; do printf \"[%s]\" \"\$a\"; done" > "$tmp/waffled"
  chmod +x "$tmp/waffled"
  out="$( "$BASH" -c "source \"$WAFFLED\" help >/dev/null 2>&1; ROOT=\"$tmp\"; COMPOSE_OVERRIDES=(infra/oci.yml \"/srv/my overrides/x.yml\"); maybe_reexec_upgrade \"$before\"" 2>&1 )"
  case "$out" in
    *"[upgrade][--override][infra/oci.yml][--override][/srv/my overrides/x.yml]") echo "PASS" ;;
    *) echo "FAIL: unexpected handoff argv: $out" ;;
  esac
'

t "maybe_reexec_upgrade is a no-op when the script is unchanged" '
  source "$WAFFLED" help >/dev/null 2>&1
  tmp="$(mktemp -d)"; trap "rm -rf \"$tmp\"" EXIT
  printf "%s\n" "same script body" > "$tmp/waffled"
  ROOT="$tmp"
  before="$(script_checksum)"
  maybe_reexec_upgrade "$before"
  echo "PASS"
'

t "maybe_reexec_upgrade never loops (guard already set -> no exec)" '
  source "$WAFFLED" help >/dev/null 2>&1
  tmp="$(mktemp -d)"; trap "rm -rf \"$tmp\"" EXIT
  printf "%s\n" "old script body" > "$tmp/waffled"
  ROOT="$tmp"
  before="$(script_checksum)"
  printf "#!/bin/sh\necho REEXEC\n" > "$tmp/waffled"; chmod +x "$tmp/waffled"
  WAFFLED_UPGRADE_REEXEC=1 maybe_reexec_upgrade "$before"
  echo "PASS"
'

# --- 5. ensure_env backfills a missing required secret into an EXISTING .env --------
# (Documents behavior that shipped in v0.8.0 — the upgrade fix relies on it running
# from the NEW script. Retrofit test: this behavior predates this test.)
t "ensure_env backfills LOCAL_JWT_SECRET without touching other values" '
  source "$WAFFLED" help >/dev/null 2>&1
  tmp="$(mktemp -d)"; trap "rm -rf \"$tmp\"" EXIT
  ENV_FILE="$tmp/.env"
  {
    echo "POSTGRES_PASSWORD=keep-this-password"
    echo "TOKEN_ENCRYPTION_KEY=keep-this-key"
    echo "POWERSYNC_JWT_PRIVATE_KEY=keep-this-pem"
  } > "$ENV_FILE"
  ensure_env >/dev/null
  grep -qE "^LOCAL_JWT_SECRET=.." "$ENV_FILE" || { echo "FAIL: LOCAL_JWT_SECRET not backfilled"; exit 0; }
  grep -qxF "POSTGRES_PASSWORD=keep-this-password" "$ENV_FILE" || { echo "FAIL: POSTGRES_PASSWORD changed"; exit 0; }
  grep -qxF "POWERSYNC_JWT_PRIVATE_KEY=keep-this-pem" "$ENV_FILE" || { echo "FAIL: POWERSYNC_JWT_PRIVATE_KEY changed"; exit 0; }
  echo "PASS"
'

# --- 6. user-facing help must point at the published troubleshooting guide ---------
t "setup links to the published troubleshooting guide" '
  grep -qF "https://docs.waffled.app/operations/troubleshooting/" "$WAFFLED" ||
    { echo "FAIL: published troubleshooting URL missing"; exit 0; }
  if grep -qF "docs/TROUBLESHOOTING.md" "$WAFFLED"; then
    echo "FAIL: stale repository-local troubleshooting path remains"
  else
    echo "PASS"
  fi
'

# --- 7. backup warnings surface the two default durability gaps ----------------------
t "backup_safety_warnings explains the default media and same-host gaps" '
  source "$WAFFLED" help >/dev/null 2>&1
  tmp="$(mktemp -d)"; trap "rm -rf \"$tmp\"" EXIT
  ENV_FILE="$tmp/.env"
  : > "$ENV_FILE"
  out="$(backup_safety_warnings)"
  case "$out" in
    *"uploaded media is not included"*"same machine"*"https://docs.waffled.app/operations/backup/"*) echo "PASS" ;;
    *) echo "FAIL: unexpected warning output: $out" ;;
  esac
'

t "backup_safety_warnings is quiet when media and offsite copies are configured" '
  source "$WAFFLED" help >/dev/null 2>&1
  tmp="$(mktemp -d)"; trap "rm -rf \"$tmp\"" EXIT
  ENV_FILE="$tmp/.env"
  {
    echo "BACKUP_INCLUDE_MEDIA=true"
    echo "BACKUP_S3_BUCKET=s3://family-backups/waffled"
  } > "$ENV_FILE"
  out="$(backup_safety_warnings)"
  [ -z "$out" ] && echo "PASS" || echo "FAIL: unexpected warning output: $out"
'

# --- 8. release checks require a clean, synchronized main branch --------------------
t "release_repository_ready accepts a clean main synchronized with origin" '
  source "$WAFFLED" help >/dev/null 2>&1
  tmp="$(mktemp -d)"; trap "rm -rf \"$tmp\"" EXIT
  git init --bare -q "$tmp/origin.git"
  git clone -q "$tmp/origin.git" "$tmp/work"
  git -C "$tmp/work" config user.email test@example.com
  git -C "$tmp/work" config user.name "Waffled Test"
  git -C "$tmp/work" switch -q -c main
  mkdir -p "$tmp/work/apps/api" "$tmp/work/apps/web" "$tmp/work/apps/ios" \
           "$tmp/work/apps/mac" "$tmp/work/infra/compose"
  printf "%s\n" "## [Unreleased]" "" "### Added" "- Ready to ship" "" "## [0.8.0]" > "$tmp/work/CHANGELOG.md"
  printf "%s\n" "{\"version\":\"0.8.0\"}" > "$tmp/work/apps/api/package.json"
  printf "%s\n" "{\"version\":\"0.8.0\"}" > "$tmp/work/apps/web/package.json"
  printf "%s\n" "WAFFLED_VERSION=0.8.0" > "$tmp/work/infra/compose/.env.example"
  printf "%s\n" "  MARKETING_VERSION: \"0.8.0\"" > "$tmp/work/apps/ios/project.yml"
  printf "%s\n" "    MARKETING_VERSION: \"0.8.0\"" > "$tmp/work/apps/mac/project.yml"
  mkdir -p "$tmp/work/apps/android/app"
  printf "%s\n" "        versionName = \"0.8.0\"" > "$tmp/work/apps/android/app/build.gradle.kts"
  git -C "$tmp/work" add .
  git -C "$tmp/work" commit -qm "test fixture"
  git -C "$tmp/work" push -qu origin main
  ROOT="$tmp/work"
  out="$(release_repository_ready "0.9.0" 2>&1)" || {
    echo "FAIL: synchronized main was rejected: $out"; exit 0;
  }
  case "$out" in
    *"Release repository checks passed"*) echo "PASS" ;;
    *) echo "FAIL: missing success message: $out" ;;
  esac
'

# --- 8b. every version site is checked, the Mac app included ------------------------
# A Mac version left behind is a release Sparkle cannot tell from the last one: it
# compares CFBundleVersion, which follows MARKETING_VERSION in apps/mac/project.yml.
t "release_repository_ready rejects a Mac version left behind" '
  source "$WAFFLED" help >/dev/null 2>&1
  tmp="$(mktemp -d)"; trap "rm -rf \"$tmp\"" EXIT
  git init --bare -q "$tmp/origin.git"
  git clone -q "$tmp/origin.git" "$tmp/work"
  git -C "$tmp/work" config user.email test@example.com
  git -C "$tmp/work" config user.name "Waffled Test"
  git -C "$tmp/work" switch -q -c main
  mkdir -p "$tmp/work/apps/api" "$tmp/work/apps/web" "$tmp/work/apps/ios" \
           "$tmp/work/apps/mac" "$tmp/work/infra/compose"
  printf "%s\n" "## [Unreleased]" "" "### Added" "- Ready to ship" "" "## [0.8.0]" > "$tmp/work/CHANGELOG.md"
  printf "%s\n" "{\"version\":\"0.8.0\"}" > "$tmp/work/apps/api/package.json"
  printf "%s\n" "{\"version\":\"0.8.0\"}" > "$tmp/work/apps/web/package.json"
  printf "%s\n" "WAFFLED_VERSION=0.8.0" > "$tmp/work/infra/compose/.env.example"
  printf "%s\n" "  MARKETING_VERSION: \"0.8.0\"" > "$tmp/work/apps/ios/project.yml"
  printf "%s\n" "    MARKETING_VERSION: \"0.7.0\"" > "$tmp/work/apps/mac/project.yml"
  mkdir -p "$tmp/work/apps/android/app"
  printf "%s\n" "        versionName = \"0.8.0\"" > "$tmp/work/apps/android/app/build.gradle.kts"
  git -C "$tmp/work" add .
  git -C "$tmp/work" commit -qm "test fixture"
  git -C "$tmp/work" push -qu origin main
  ROOT="$tmp/work"
  set +e
  out="$(release_repository_ready "0.9.0" 2>&1)"
  rc=$?
  set -e
  [ "$rc" -ne 0 ] || { echo "FAIL: a stale Mac version was accepted"; exit 0; }
  case "$out" in
    *"mac=0.7.0"*) echo "PASS" ;;
    *) echo "FAIL: the drift report does not name the Mac version: $out" ;;
  esac
'

# The Android versionName is a version site too; a release that skips it ships an APK
# whose version disagrees with the images and the .env.
t "release_repository_ready rejects an Android versionName left behind" '
  source "$WAFFLED" help >/dev/null 2>&1
  tmp="$(mktemp -d)"; trap "rm -rf \"$tmp\"" EXIT
  git init --bare -q "$tmp/origin.git"
  git clone -q "$tmp/origin.git" "$tmp/work"
  git -C "$tmp/work" config user.email test@example.com
  git -C "$tmp/work" config user.name "Waffled Test"
  git -C "$tmp/work" switch -q -c main
  mkdir -p "$tmp/work/apps/api" "$tmp/work/apps/web" "$tmp/work/apps/ios" \
           "$tmp/work/apps/mac" "$tmp/work/apps/android/app" "$tmp/work/infra/compose"
  printf "%s\n" "## [Unreleased]" "" "### Added" "- Ready to ship" "" "## [0.8.0]" > "$tmp/work/CHANGELOG.md"
  printf "%s\n" "{\"version\":\"0.8.0\"}" > "$tmp/work/apps/api/package.json"
  printf "%s\n" "{\"version\":\"0.8.0\"}" > "$tmp/work/apps/web/package.json"
  printf "%s\n" "WAFFLED_VERSION=0.8.0" > "$tmp/work/infra/compose/.env.example"
  printf "%s\n" "  MARKETING_VERSION: \"0.8.0\"" > "$tmp/work/apps/ios/project.yml"
  printf "%s\n" "    MARKETING_VERSION: \"0.8.0\"" > "$tmp/work/apps/mac/project.yml"
  printf "%s\n" "        versionName = \"0.7.0\"" > "$tmp/work/apps/android/app/build.gradle.kts"
  git -C "$tmp/work" add .
  git -C "$tmp/work" commit -qm "test fixture"
  git -C "$tmp/work" push -qu origin main
  ROOT="$tmp/work"
  set +e
  out="$(release_repository_ready "0.9.0" 2>&1)"
  rc=$?
  set -e
  [ "$rc" -ne 0 ] || { echo "FAIL: a stale Android versionName was accepted"; exit 0; }
  case "$out" in
    *"android=0.7.0"*) echo "PASS" ;;
    *) echo "FAIL: the drift report does not name the Android version: $out" ;;
  esac
'

# --- 8c. bump_line rewrites the version site, or says it could not --------------------
# The bump is a `sed` whose expression and target file are written apart from each other.
# An expression that matches nothing leaves the file byte-identical, and the release then
# commits and tags with that site left behind — the exact drift the checks above reject.
t "bump_line rewrites exactly the Mac MARKETING_VERSION line" '
  source "$WAFFLED" help >/dev/null 2>&1
  tmp="$(mktemp -d)"; trap "rm -rf \"$tmp\"" EXIT
  cp "$ROOT/apps/mac/project.yml" "$tmp/project.yml"

  bump_line "$tmp/project.yml" "s/^([[:space:]]*MARKETING_VERSION:[[:space:]]*).*/\\1\"9.9.9\"/"

  count="$(grep -c "MARKETING_VERSION: \"9.9.9\"" "$tmp/project.yml" || true)"
  [ "$count" -eq 1 ] || { echo "FAIL: expected one bumped line, got $count"; exit 0; }
  changed="$(diff "$ROOT/apps/mac/project.yml" "$tmp/project.yml" | grep -c "^[<>]" || true)"
  [ "$changed" -eq 2 ] || { echo "FAIL: $changed diff lines, so more than one line moved"; exit 0; }
  echo "PASS"
'

t "bump_line fails loudly when the pattern matches nothing" '
  source "$WAFFLED" help >/dev/null 2>&1
  tmp="$(mktemp -d)"; trap "rm -rf \"$tmp\"" EXIT
  printf "%s\n" "name: Waffled" > "$tmp/project.yml"

  set +e
  out="$(bump_line "$tmp/project.yml" "s/^([[:space:]]*MARKETING_VERSION:[[:space:]]*).*/\\1\"9.9.9\"/" 2>&1)"
  rc=$?
  set -e

  [ "$rc" -ne 0 ] || { echo "FAIL: an unmatched pattern was accepted"; exit 0; }
  case "$out" in
    *"$tmp/project.yml"*MARKETING_VERSION*) echo "PASS" ;;
    *) echo "FAIL: the failure names neither the file nor the pattern: $out" ;;
  esac
'

# --- 8d. the Android version site -----------------------------------------------------
# versionCode must rise with every release (Android refuses a downgrade) and is derived
# from X.Y.Z, so it can never drift from versionName: major*10000 + minor*100 + patch.
t "android_version_code derives a monotonic integer from X.Y.Z" '
  source "$WAFFLED" help >/dev/null 2>&1
  [ "$(android_version_code 0.15.3)" = "1503" ] || { echo "FAIL: 0.15.3 -> $(android_version_code 0.15.3)"; exit 0; }
  [ "$(android_version_code 1.0.0)" = "10000" ] || { echo "FAIL: 1.0.0 -> $(android_version_code 1.0.0)"; exit 0; }
  [ "$(android_version_code 0.16.0)" -gt "$(android_version_code 0.15.99)" ] || { echo "FAIL: not monotonic"; exit 0; }
  echo "PASS"
'

t "bump_android_version rewrites versionName and versionCode only" '
  source "$WAFFLED" help >/dev/null 2>&1
  tmp="$(mktemp -d)"; trap "rm -rf \"$tmp\"" EXIT
  cp "$ROOT/apps/android/app/build.gradle.kts" "$tmp/build.gradle.kts"

  bump_android_version "$tmp/build.gradle.kts" "9.8.7"

  grep -q "versionName = \"9.8.7\"" "$tmp/build.gradle.kts" || { echo "FAIL: versionName not bumped"; exit 0; }
  grep -q "versionCode = 90807" "$tmp/build.gradle.kts" || { echo "FAIL: versionCode not bumped"; exit 0; }
  changed="$(diff "$ROOT/apps/android/app/build.gradle.kts" "$tmp/build.gradle.kts" | grep -c "^[<>]" || true)"
  [ "$changed" -eq 4 ] || { echo "FAIL: $changed diff lines, expected exactly two lines changed"; exit 0; }
  echo "PASS"
'

# --- 9. backup verification restores only into a disposable Postgres container ------
t "verify_backup_restore exercises the dump and removes its disposable database" '
  source "$WAFFLED" help >/dev/null 2>&1
  tmp="$(mktemp -d)"; trap "rm -rf \"$tmp\"" EXIT
  DOCKER_LOG="$tmp/docker.log"

  docker() {
    printf "%s\n" "$*" >> "$DOCKER_LOG"
    case "$*" in
      "ps --format {{.Names}}") echo "waffled-backup" ;;
      "inspect --format {{.Config.Image}} waffled-postgres") echo "postgres:16" ;;
      "run -d "*) echo "restore-drill-id" ;;
      "exec waffled-backup sh -c gunzip -c "*) echo "SELECT 1;" ;;
      "exec -i "*) cat >/dev/null ;;
      *" -Atc SELECT 1"*) echo "1" ;;
      *" -Atc SELECT to_regclass("*) echo "t" ;;
      *) return 0 ;;
    esac
  }

  out="$(verify_backup_restore "waffled-test.sql.gz" 2>&1)" || {
    echo "FAIL: verification failed: $out"; exit 0;
  }
  grep -q "run -d .*postgres:16" "$DOCKER_LOG" || {
    echo "FAIL: disposable Postgres was not started"; exit 0;
  }
  grep -q "exec -i waffled-restore-drill-.* psql" "$DOCKER_LOG" || {
    echo "FAIL: dump was not piped into disposable Postgres"; exit 0;
  }
  grep -q "rm -f waffled-restore-drill-" "$DOCKER_LOG" || {
    echo "FAIL: disposable Postgres was not removed"; exit 0;
  }
  case "$out" in
    *"Backup verified"*) echo "PASS" ;;
    *) echo "FAIL: missing success message: $out" ;;
  esac
'

# --- 10. release checks reject stale main and isolate test credentials --------------
t "release_repository_ready rejects main when origin has advanced" '
  source "$WAFFLED" help >/dev/null 2>&1
  tmp="$(mktemp -d)"; trap "rm -rf \"$tmp\"" EXIT
  git init --bare -q "$tmp/origin.git"
  git clone -q "$tmp/origin.git" "$tmp/work"
  git -C "$tmp/work" config user.email test@example.com
  git -C "$tmp/work" config user.name "Waffled Test"
  git -C "$tmp/work" switch -q -c main
  mkdir -p "$tmp/work/apps/api" "$tmp/work/apps/web" "$tmp/work/apps/ios" \
           "$tmp/work/apps/mac" "$tmp/work/infra/compose"
  printf "%s\n" "## [Unreleased]" "" "### Added" "- Ready to ship" "" "## [0.8.0]" > "$tmp/work/CHANGELOG.md"
  printf "%s\n" "{\"version\":\"0.8.0\"}" > "$tmp/work/apps/api/package.json"
  printf "%s\n" "{\"version\":\"0.8.0\"}" > "$tmp/work/apps/web/package.json"
  printf "%s\n" "WAFFLED_VERSION=0.8.0" > "$tmp/work/infra/compose/.env.example"
  printf "%s\n" "  MARKETING_VERSION: \"0.8.0\"" > "$tmp/work/apps/ios/project.yml"
  printf "%s\n" "    MARKETING_VERSION: \"0.8.0\"" > "$tmp/work/apps/mac/project.yml"
  mkdir -p "$tmp/work/apps/android/app"
  printf "%s\n" "        versionName = \"0.8.0\"" > "$tmp/work/apps/android/app/build.gradle.kts"
  git -C "$tmp/work" add .
  git -C "$tmp/work" commit -qm "test fixture"
  git -C "$tmp/work" push -qu origin main
  git clone -q --branch main "$tmp/origin.git" "$tmp/other"
  git -C "$tmp/other" config user.email test@example.com
  git -C "$tmp/other" config user.name "Waffled Test"
  printf "%s\n" "new remote work" > "$tmp/other/remote-change"
  git -C "$tmp/other" add remote-change
  git -C "$tmp/other" commit -qm "advance remote"
  git -C "$tmp/other" push -q origin main
  ROOT="$tmp/work"
  set +e
  out="$(release_repository_ready "0.9.0" 2>&1)"
  rc=$?
  set -e
  [ "$rc" -ne 0 ] || { echo "FAIL: stale main was accepted"; exit 0; }
  case "$out" in
    *"behind origin/main"*) echo "PASS" ;;
    *) echo "FAIL: stale-main guidance missing: $out" ;;
  esac
'

t "run_release_api_step strips ambient AI provider configuration" '
  source "$WAFFLED" help >/dev/null 2>&1
  tmp="$(mktemp -d)"; trap "rm -rf \"$tmp\"" EXIT
  ROOT="$tmp"
  mkdir -p "$ROOT/apps/api"
  printf "%s\n" \
    "#!/bin/sh" \
    "[ -z \"\${ANTHROPIC_API_KEY:-}\" ] || exit 1" \
    "[ -z \"\${ANTHROPIC_MODEL:-}\" ] || exit 1" \
    "[ -z \"\${OPENAI_API_KEY:-}\" ] || exit 1" \
    "[ -z \"\${OPENAI_BASE_URL:-}\" ] || exit 1" \
    "[ -z \"\${OPENAI_MODEL:-}\" ] || exit 1" \
    "[ -z \"\${OLLAMA_HOST:-}\" ] || exit 1" \
    "[ -z \"\${OLLAMA_MODEL:-}\" ] || exit 1" \
    "echo CLEAN" > "$tmp/check-env"
  chmod +x "$tmp/check-env"
  export ANTHROPIC_API_KEY=secret ANTHROPIC_MODEL=model
  export OPENAI_API_KEY=secret OPENAI_BASE_URL=http://localhost OPENAI_MODEL=model
  export OLLAMA_HOST=http://localhost OLLAMA_MODEL=model
  out="$(run_release_api_step "credential check" "$tmp/check-env" 2>&1)" || {
    echo "FAIL: provider configuration leaked into release tests: $out"; exit 0;
  }
  case "$out" in
    *CLEAN*) echo "PASS" ;;
    *) echo "FAIL: sanitized command did not run: $out" ;;
  esac
'

# --- 11. backup verification rejects corrupt archives before restore ----------------
t "verify_backup_restore rejects a corrupt archive before starting Postgres" '
  source "$WAFFLED" help >/dev/null 2>&1
  tmp="$(mktemp -d)"; trap "rm -rf \"$tmp\"" EXIT
  DOCKER_LOG="$tmp/docker.log"

  docker() {
    printf "%s\n" "$*" >> "$DOCKER_LOG"
    case "$*" in
      "ps --format {{.Names}}") echo "waffled-backup" ;;
      "exec waffled-backup test -f "*) return 0 ;;
      "exec waffled-backup sh -c gunzip -t "*) return 1 ;;
      *) return 0 ;;
    esac
  }

  set +e
  out="$(verify_backup_restore "waffled-corrupt.sql.gz" 2>&1)"
  rc=$?
  set -e
  [ "$rc" -ne 0 ] || { echo "FAIL: corrupt archive was accepted"; exit 0; }
  if grep -q "^run " "$DOCKER_LOG"; then
    echo "FAIL: Postgres started for a corrupt archive"; exit 0
  fi
  echo "PASS"
'

# --- 12. a failed release check must SAY which step failed -------------------------
# Regression: release_project_checks accumulated `fail=1` and ended with a bare
# `[ "$fail" -eq 0 ] || return 1`, so a run whose FIRST step failed still executed
# every remaining step and then exited silently. The operator saw the last step's
# green tick and a returned prompt, with no indication of what actually broke.
t "a failed release step is named in the end-of-run summary" '
  source "$WAFFLED" help >/dev/null 2>&1
  tmp="$(mktemp -d)"; trap "rm -rf \"$tmp\"" EXIT

  reset_release_failures   # the file is keyed on $$; a recycled PID must not leak in
  set +e
  run_release_step "green step" "$tmp" true  >/dev/null 2>&1
  run_release_step "red step"   "$tmp" false >/dev/null 2>&1
  out="$(report_release_failures 2>&1)"
  rc=$?
  set -e

  [ "$rc" -ne 0 ] || { echo "FAIL: summary reported success despite a failed step"; exit 0; }
  case "$out" in
    *"red step"*) ;;
    *) echo "FAIL: summary never named the failed step: $out"; exit 0 ;;
  esac
  case "$out" in
    *"green step"*) echo "FAIL: summary named a step that passed: $out"; exit 0 ;;
  esac
  echo "PASS"
'

# Checks run in parallel lanes as background subshells. A shell variable assigned inside
# a background subshell never reaches the parent, so bookkeeping kept in a variable would
# silently drop every failure that happened in a lane — restoring the exact silent-exit
# bug the summary was added to kill.
t "a failure inside a background lane still reaches the summary" '
  source "$WAFFLED" help >/dev/null 2>&1
  tmp="$(mktemp -d)"; trap "rm -rf \"$tmp\"" EXIT

  reset_release_failures   # the file is keyed on $$; a recycled PID must not leak in
  set +e
  ( run_release_step "lane step" "$tmp" false >/dev/null 2>&1 ) &
  wait
  out="$(report_release_failures 2>&1)"
  rc=$?
  set -e

  [ "$rc" -ne 0 ] || { echo "FAIL: a background lane failure was lost"; exit 0; }
  case "$out" in
    *"lane step"*) echo "PASS" ;;
    *) echo "FAIL: summary never named the lane step: $out" ;;
  esac
'

# A lane records its own step failures as it goes, so a lane that is KILLED records
# nothing at all. Trusting the file alone then reads an empty file as "everything
# passed" — and the release proceeds to bump, commit and tag on checks that never ran.
# That is worse than the silent exit this summary replaced: a confident false green.
t "a lane killed mid-run fails the release instead of passing it" '
  source "$WAFFLED" help >/dev/null 2>&1
  reset_release_failures

  # A lane that dies having recorded nothing. `sh -c` because $$ inside it is that
  # child'"'"'s own PID — bash keeps $$ at the parent even in a subshell, and BASHPID is
  # bash 4.0+, which the 3.2 compat target rules out.
  sh -c '"'"'kill -9 $$'"'"' &
  pid=$!

  set +e
  wait_for_lane "misc" "$pid" >/dev/null 2>&1
  out="$(report_release_failures 2>&1)"
  rc=$?
  set -e

  [ "$rc" -ne 0 ] || { echo "FAIL: a killed lane was reported as a pass"; exit 0; }
  case "$out" in
    *"misc lane"*) echo "PASS" ;;
    *) echo "FAIL: summary never mentioned the dead lane: $out" ;;
  esac
'

# …but a lane that finishes normally must not be reported as dead, or every clean run
# would fail.
t "a lane that exits cleanly is not reported as dead" '
  source "$WAFFLED" help >/dev/null 2>&1
  reset_release_failures

  ( true ) &
  pid=$!

  set +e
  wait_for_lane "web" "$pid" >/dev/null 2>&1
  rc_lane=$?
  out="$(report_release_failures 2>&1)"
  rc=$?
  set -e

  [ "$rc_lane" -eq 0 ] || { echo "FAIL: a clean lane was treated as dead"; exit 0; }
  [ "$rc" -eq 0 ] || { echo "FAIL: clean lane produced a failure summary: $out"; exit 0; }
  echo "PASS"
'

# Ctrl-C must take the lanes down with it. A lane is a background job in a script, so
# bash sets its SIGINT to ignored and it shares the shell process group — interrupting
# the run used to leave testcontainers, a Docker build and a chromium still burning the
# machine after the operator got their prompt back. The lane shell is not enough either:
# the expensive things are its CHILDREN.
t "kill_process_tree reaps a lane child, not just the lane shell" '
  source "$WAFFLED" help >/dev/null 2>&1
  tmp="$(mktemp -d)"; trap "rm -rf \"$tmp\"" EXIT

  # A stand-in lane: a subshell that spawns a long-running child and then waits, the
  # same shape as a lane running vitest or a Docker build.
  ( sh -c "echo \$\$ > $tmp/child.pid; sleep 60" & sleep 60 ) &
  lane=$!

  for _ in 1 2 3 4 5; do [ -s "$tmp/child.pid" ] && break; sleep 1; done
  child="$(cat "$tmp/child.pid" 2>/dev/null || echo 0)"
  [ "$child" -gt 0 ] || { echo "FAIL: the stand-in lane never spawned a child"; exit 0; }
  kill -0 "$child" 2>/dev/null || { echo "FAIL: child was not alive to begin with"; exit 0; }

  kill_process_tree "$lane"
  wait "$lane" 2>/dev/null || true
  sleep 1

  if kill -0 "$child" 2>/dev/null; then
    kill -9 "$child" 2>/dev/null || true
    echo "FAIL: the child survived — lane children would be orphaned on Ctrl-C"
  else
    echo "PASS"
  fi
'

# The failures file must not outlive the run. An earlier version derived its name from
# $$ and never deleted it, which left one file per run lying around in TMPDIR.
t "the failures file is unpredictable, private to the run, and cleaned up" '
  source "$WAFFLED" help >/dev/null 2>&1

  reset_release_failures
  first="$(release_failed_path)"
  [ -n "$first" ] && [ -f "$first" ] || { echo "FAIL: no failures file was created"; exit 0; }
  case "$first" in
    *waffled-release-failures.??????) ;;
    *) echo "FAIL: name is not mktemp-random: $first"; exit 0 ;;
  esac

  record_release_failure "some step"
  clear_release_failures
  [ -f "$first" ] && { echo "FAIL: failures file survived the run: $first"; exit 0; }

  # A second run must not reuse the first name.
  reset_release_failures
  second="$(release_failed_path)"
  clear_release_failures
  [ "$first" != "$second" ] || { echo "FAIL: two runs shared a path: $first"; exit 0; }
  echo "PASS"
'

# The heartbeat is a background job like the lanes are; it must not outlive the phase.
t "the progress ticker starts and is reaped on stop" '
  source "$WAFFLED" help >/dev/null 2>&1

  start_release_ticker
  pid="${release_ticker_pid:-}"
  [ -n "$pid" ] || { echo "FAIL: the ticker never started"; exit 0; }
  kill -0 "$pid" 2>/dev/null || { echo "FAIL: the ticker was not running"; exit 0; }

  stop_release_ticker
  sleep 1
  if kill -0 "$pid" 2>/dev/null; then
    kill -9 "$pid" 2>/dev/null || true
    echo "FAIL: the ticker outlived stop_release_ticker"
  else
    [ -z "${release_ticker_pid:-}" ] && echo "PASS" || echo "FAIL: ticker pid not cleared"
  fi
'

# A clean run must stay quiet and succeed, so the summary cannot become noise.
t "report_release_failures is silent and succeeds when every step passed" '
  source "$WAFFLED" help >/dev/null 2>&1
  tmp="$(mktemp -d)"; trap "rm -rf \"$tmp\"" EXIT

  reset_release_failures   # the file is keyed on $$; a recycled PID must not leak in
  set +e
  run_release_step "green step" "$tmp" true >/dev/null 2>&1
  out="$(report_release_failures 2>&1)"
  rc=$?
  set -e

  [ "$rc" -eq 0 ] || { echo "FAIL: clean run reported failure: $out"; exit 0; }
  [ -z "$out" ] || { echo "FAIL: clean run printed a summary: $out"; exit 0; }
  echo "PASS"
'

# --- 13. chaining the Mac half of a release ----------------------------------------
# After the tag is pushed, `./waffled release` offers to run apps/mac/Scripts/release-mac.sh
# for you — but only where that can possibly work. Every test below points both knobs
# (MAC_RELEASE_SCRIPT, MAC_SIGNING_CONF) at a temp dir: on the real signing Mac every
# default guard is TRUE, so a test that forgot would start a 40-minute notarized build.

# The signing identity lives in one Mac's login Keychain. Everywhere else the release is
# already finished — the note is information, not a failure.
t "a machine that cannot sign gets the hand-off note, not a failed release" '
  source "$WAFFLED" help >/dev/null 2>&1
  tmp="$(mktemp -d)"; trap "rm -rf \"$tmp\"" EXIT
  cat > "$tmp/release-mac.sh" <<EOF
#!/bin/sh
touch "$tmp/ran"
EOF
  chmod +x "$tmp/release-mac.sh"
  MAC_RELEASE_SCRIPT="$tmp/release-mac.sh"
  MAC_SIGNING_CONF="$tmp/absent.conf"      # the one missing piece
  uname() { echo Darwin; }
  gh() { :; }

  set +e
  out="$(mac_release_step 9.9.9 </dev/null 2>&1)"
  rc=$?
  set -e

  [ "$rc" -eq 0 ] || { echo "FAIL: the release failed on a machine that cannot sign (rc=$rc)"; exit 0; }
  mac_can_sign && { echo "FAIL: mac_can_sign said yes with no signing config"; exit 0; }
  [ -f "$tmp/ran" ] && { echo "FAIL: release-mac.sh ran with no signing config"; exit 0; }
  case "$out" in
    *"Still to do on the signing Mac"*) ;;
    *) echo "FAIL: no hand-off note: $out"; exit 0 ;;
  esac
  case "$out" in
    *"$tmp/absent.conf"*) echo "PASS" ;;
    *) echo "FAIL: the note never named what was missing: $out" ;;
  esac
'

# The whole point: on the signing Mac, one command.
t "answering yes runs release-mac.sh with this release version" '
  source "$WAFFLED" help >/dev/null 2>&1
  tmp="$(mktemp -d)"; trap "rm -rf \"$tmp\"" EXIT
  cat > "$tmp/release-mac.sh" <<EOF
#!/bin/sh
printf "%s" "\$1" > "$tmp/ran"
EOF
  chmod +x "$tmp/release-mac.sh"
  MAC_RELEASE_SCRIPT="$tmp/release-mac.sh"
  MAC_SIGNING_CONF="$tmp/signing.conf"; : > "$MAC_SIGNING_CONF"
  uname() { echo Darwin; }
  gh() { :; }
  stdin_is_terminal() { return 0; }        # [ -t 0 ] cannot be faked from a pipe
  mac_can_sign || { echo "FAIL: mac_can_sign said no with every condition met"; exit 0; }

  set +e
  out="$(mac_release_step 1.2.3 <<< "" 2>&1)"   # Enter = yes
  rc=$?
  set -e

  [ "$rc" -eq 0 ] || { echo "FAIL: a clean Mac release returned $rc: $out"; exit 0; }
  [ -f "$tmp/ran" ] || { echo "FAIL: release-mac.sh never ran: $out"; exit 0; }
  got="$(cat "$tmp/ran")"
  [ "$got" = "1.2.3" ] || { echo "FAIL: release-mac.sh got version \"$got\", not 1.2.3"; exit 0; }
  # …and no reminder to do the thing it just did.
  case "$out" in
    *"Still to do on the signing Mac"*) echo "FAIL: told to run what it already ran: $out"; exit 0 ;;
  esac
  echo "PASS"
'

# Ctrl-D at the prompt is someone backing out, and the read fails rather than returning a
# line. Resolving that to the empty string would make it identical to Enter — consent to a
# forty-minute notarized build, given at the moment they tried to leave.
t "EOF at the prompt declines, it does not consent" '
  source "$WAFFLED" help >/dev/null 2>&1
  tmp="$(mktemp -d)"; trap "rm -rf \"$tmp\"" EXIT
  cat > "$tmp/release-mac.sh" <<EOF
#!/bin/sh
touch "$tmp/ran"
EOF
  chmod +x "$tmp/release-mac.sh"
  MAC_RELEASE_SCRIPT="$tmp/release-mac.sh"
  MAC_SIGNING_CONF="$tmp/signing.conf"; : > "$MAC_SIGNING_CONF"
  uname() { echo Darwin; }
  gh() { :; }
  stdin_is_terminal() { return 0; }

  set +e
  out="$(mac_release_step 1.2.3 < /dev/null 2>&1)"   # a read that fails, not an empty line
  rc=$?
  set -e

  [ "$rc" -eq 0 ] || { echo "FAIL: backing out returned $rc: $out"; exit 0; }
  [ -f "$tmp/ran" ] && { echo "FAIL: EOF started the build: $out"; exit 0; }
  case "$out" in
    *"Still to do on the signing Mac"*) echo "PASS" ;;
    *) echo "FAIL: declining left no hand-off note: $out" ;;
  esac
'

t "answering no leaves the hand-off note and runs nothing" '
  source "$WAFFLED" help >/dev/null 2>&1
  tmp="$(mktemp -d)"; trap "rm -rf \"$tmp\"" EXIT
  cat > "$tmp/release-mac.sh" <<EOF
#!/bin/sh
touch "$tmp/ran"
EOF
  chmod +x "$tmp/release-mac.sh"
  MAC_RELEASE_SCRIPT="$tmp/release-mac.sh"
  MAC_SIGNING_CONF="$tmp/signing.conf"; : > "$MAC_SIGNING_CONF"
  uname() { echo Darwin; }
  gh() { :; }
  stdin_is_terminal() { return 0; }

  set +e
  out="$(mac_release_step 1.2.3 <<< "n" 2>&1)"
  rc=$?
  set -e

  [ "$rc" -eq 0 ] || { echo "FAIL: declining the Mac step failed the release (rc=$rc)"; exit 0; }
  [ -f "$tmp/ran" ] && { echo "FAIL: release-mac.sh ran after a no"; exit 0; }
  case "$out" in
    *"Still to do on the signing Mac"*) echo "PASS" ;;
    *) echo "FAIL: declining printed no hand-off note: $out" ;;
  esac
'

# --no-mac is for the operator who will do the Mac half later (or on another Mac).
t "--no-mac skips the offer even where signing would work" '
  source "$WAFFLED" help >/dev/null 2>&1
  tmp="$(mktemp -d)"; trap "rm -rf \"$tmp\"" EXIT
  cat > "$tmp/release-mac.sh" <<EOF
#!/bin/sh
touch "$tmp/ran"
EOF
  chmod +x "$tmp/release-mac.sh"
  MAC_RELEASE_SCRIPT="$tmp/release-mac.sh"
  MAC_SIGNING_CONF="$tmp/signing.conf"; : > "$MAC_SIGNING_CONF"
  uname() { echo Darwin; }
  gh() { :; }
  stdin_is_terminal() { return 0; }
  mac_release_skip=yes

  set +e
  out="$(mac_release_step 1.2.3 <<< "" 2>&1)"
  rc=$?
  set -e

  [ "$rc" -eq 0 ] || { echo "FAIL: --no-mac failed the release (rc=$rc)"; exit 0; }
  [ -f "$tmp/ran" ] && { echo "FAIL: --no-mac still ran release-mac.sh"; exit 0; }
  case "$out" in
    *"Still to do on the signing Mac"*) echo "PASS" ;;
    *) echo "FAIL: --no-mac printed no hand-off note: $out" ;;
  esac
'

# The flag is position-independent and must not reach the version/`check` parsing —
# `release check --no-mac` still has to satisfy the one-argument check.
t "--no-mac is taken out of the release arguments wherever it appears" '
  source "$WAFFLED" help >/dev/null 2>&1

  release_mac_flag_scan check --no-mac
  [ "$mac_release_skip" = yes ] || { echo "FAIL: the flag was not seen"; exit 0; }
  [ "${#REL_ARGS[@]}" -eq 1 ] || { echo "FAIL: ${#REL_ARGS[@]} args left, not 1"; exit 0; }
  [ "${REL_ARGS[0]}" = check ] || { echo "FAIL: wrong arg survived: ${REL_ARGS[0]}"; exit 0; }

  release_mac_flag_scan --no-mac 1.2.3
  [ "$mac_release_skip" = yes ] || { echo "FAIL: a leading flag was not seen"; exit 0; }
  [ "${REL_ARGS[0]}" = 1.2.3 ] || { echo "FAIL: wrong arg survived: ${REL_ARGS[0]}"; exit 0; }

  release_mac_flag_scan 1.2.3
  [ "$mac_release_skip" = no ] || { echo "FAIL: the flag appeared out of nowhere"; exit 0; }
  echo "PASS"
'

# `./waffled release` is a lane inside `./waffled release check` and runs from scripts.
# A prompt with no terminal behind it would block the whole release forever.
t "a release with no terminal on stdin prints the note instead of prompting" '
  source "$WAFFLED" help >/dev/null 2>&1
  tmp="$(mktemp -d)"; trap "rm -rf \"$tmp\"" EXIT
  cat > "$tmp/release-mac.sh" <<EOF
#!/bin/sh
touch "$tmp/ran"
EOF
  chmod +x "$tmp/release-mac.sh"
  MAC_RELEASE_SCRIPT="$tmp/release-mac.sh"
  MAC_SIGNING_CONF="$tmp/signing.conf"; : > "$MAC_SIGNING_CONF"
  uname() { echo Darwin; }
  gh() { :; }
  # no stdin_is_terminal stub: /dev/null makes [ -t 0 ] genuinely false

  set +e
  out="$(mac_release_step 1.2.3 </dev/null 2>&1)"
  rc=$?
  set -e

  [ "$rc" -eq 0 ] || { echo "FAIL: a non-interactive run failed the release (rc=$rc)"; exit 0; }
  [ -f "$tmp/ran" ] && { echo "FAIL: release-mac.sh ran unasked with no terminal"; exit 0; }
  case "$out" in
    *"Still to do on the signing Mac"*) echo "PASS" ;;
    *) echo "FAIL: no hand-off note without a terminal: $out" ;;
  esac
'

# The DMG failing is not the release failing: the commit, the tag and the push already
# happened, and release-mac.sh is idempotent. Say both, and still exit non-zero.
t "a failed release-mac.sh is reported without implying the tag failed" '
  source "$WAFFLED" help >/dev/null 2>&1
  tmp="$(mktemp -d)"; trap "rm -rf \"$tmp\"" EXIT
  cat > "$tmp/release-mac.sh" <<EOF
#!/bin/sh
exit 3
EOF
  chmod +x "$tmp/release-mac.sh"
  MAC_RELEASE_SCRIPT="$tmp/release-mac.sh"
  MAC_SIGNING_CONF="$tmp/signing.conf"; : > "$MAC_SIGNING_CONF"
  uname() { echo Darwin; }
  gh() { :; }
  stdin_is_terminal() { return 0; }

  set +e
  out="$(mac_release_step 1.2.3 <<< "" 2>&1)"
  rc=$?
  set -e

  [ "$rc" -ne 0 ] || { echo "FAIL: a failed release-mac.sh reported success"; exit 0; }
  case "$out" in
    *"v1.2.3"*) ;;
    *) echo "FAIL: the failure never named the tag that is already pushed: $out"; exit 0 ;;
  esac
  # The full path, not the bare name the prompt also prints.
  case "$out" in
    *"apps/mac/Scripts/release-mac.sh 1.2.3"*) echo "PASS" ;;
    *) echo "FAIL: the failure never says to re-run release-mac.sh: $out" ;;
  esac
'

# --- 14. secrets and dumps are owner-only (security M-27) --------------------------
t "ensure_env leaves .env readable by its owner only, new or existing" '
  source "$WAFFLED" help >/dev/null 2>&1
  tmp="$(mktemp -d)"; trap "rm -rf \"$tmp\"" EXIT
  mode() { ls -l "$1" | cut -c1-10; }
  ENV_FILE="$tmp/.env"
  ensure_env >/dev/null 2>&1
  [ "$(mode "$ENV_FILE")" = "-rw-------" ] || { echo "FAIL: new .env is $(mode "$ENV_FILE")"; exit 0; }
  chmod 644 "$ENV_FILE"
  ensure_env >/dev/null 2>&1
  [ "$(mode "$ENV_FILE")" = "-rw-------" ] || { echo "FAIL: existing .env stayed $(mode "$ENV_FILE")"; exit 0; }
  echo "PASS"
'

t "a backup run writes owner-only dumps and asks S3 for server-side encryption" '
  if [ "$(date +%N)" = "N" ] || ! stat -c %s / >/dev/null 2>&1; then echo "PASS (skipped: backup.sh needs GNU date and stat; CI runs it)"; exit 0; fi
  tmp="$(mktemp -d)"; trap "rm -rf \"$tmp\"" EXIT
  mkdir -p "$tmp/bin" "$tmp/out"
  printf "#!/bin/sh\necho \"-- dump\"\n" > "$tmp/bin/pg_dump"
  printf "#!/bin/sh\nexit 0\n" > "$tmp/bin/psql"
  printf "#!/bin/sh\necho \"\$*\" >> \"%s/aws-args\"\n" "$tmp" > "$tmp/bin/aws"
  chmod +x "$tmp/bin/"*
  run() { (umask 022; PATH="$tmp/bin:$PATH" DATABASE_URL=postgres://x BACKUP_DIR="$tmp/out" BACKUP_S3_BUCKET=s3://b/w "$@" bash "$(dirname "$WAFFLED")/infra/compose/backup/backup.sh" >/dev/null 2>&1); }
  run env
  dump="$(ls "$tmp/out"/waffled-*.sql.gz | head -1)"
  [ -n "$dump" ] || { echo "FAIL: no dump written"; exit 0; }
  [ "$(ls -l "$dump" | cut -c1-10)" = "-rw-------" ] || { echo "FAIL: dump is $(ls -l "$dump" | cut -c1-10)"; exit 0; }
  grep -q -- "--sse AES256" "$tmp/aws-args" || { echo "FAIL: AWS upload without --sse: $(cat "$tmp/aws-args")"; exit 0; }
  : > "$tmp/aws-args"
  run env BACKUP_S3_ENDPOINT=https://minio.local
  grep -q -- "--sse" "$tmp/aws-args" && { echo "FAIL: --sse sent to a custom endpoint by default"; exit 0; }
  echo "PASS"
'

# --- set_env_var writes values with sed-special characters verbatim (CLI-03) ---------
t "set_env_var keeps & \\ / | in values intact" '
  source "$WAFFLED" help >/dev/null 2>&1
  tmp="$(mktemp -d)"; ENV_FILE="$tmp/.env"
  printf "%s\n" "KEEP=1" "SECRET=old" "OTHER=x" > "$ENV_FILE"
  val='"'"'a&b\c/d|e$f'"'"'
  set_env_var SECRET "$val"
  set_env_var NEWKEY "$val"
  got="$(grep "^SECRET=" "$ENV_FILE")"; new="$(grep "^NEWKEY=" "$ENV_FILE")"
  [ "$got" = "SECRET=$val" ] || { echo "FAIL: replaced value is [$got]"; exit 0; }
  [ "$new" = "NEWKEY=$val" ] || { echo "FAIL: appended value is [$new]"; exit 0; }
  [ "$(grep -c "" "$ENV_FILE")" = 4 ] || { echo "FAIL: line count changed: $(cat "$ENV_FILE")"; exit 0; }
  grep -qxF "KEEP=1" "$ENV_FILE" && grep -qxF "OTHER=x" "$ENV_FILE" || { echo "FAIL: other lines touched"; exit 0; }
  [ "$(ls -A "$tmp")" = ".env" ] || { echo "FAIL: extra files next to .env: $(ls -A "$tmp")"; exit 0; }
  echo PASS
'

t "set_env_var replaces .env atomically, keeping its mode and blank lines" '
  source "$WAFFLED" help >/dev/null 2>&1
  tmp="$(mktemp -d)"; ENV_FILE="$tmp/.env"
  printf "%s\n" "A=1" "" "SECRET=old" "" "" > "$ENV_FILE"; chmod 640 "$ENV_FILE"
  before="$(ls -i "$ENV_FILE" | awk "{print \$1}")"
  set_env_var SECRET new || { echo "FAIL: returned non-zero"; exit 0; }
  [ "$(cat "$ENV_FILE"; echo .)" = "$(printf "%s\n" "A=1" "" "SECRET=new" "" ""; echo .)" ] || { echo "FAIL: content [$(cat -A "$ENV_FILE" 2>/dev/null || cat "$ENV_FILE")]"; exit 0; }
  mode="$(stat -c %a "$ENV_FILE" 2>/dev/null || stat -f %Lp "$ENV_FILE")"
  [ "$mode" = 640 ] || { echo "FAIL: mode is $mode"; exit 0; }
  after="$(ls -i "$ENV_FILE" | awk "{print \$1}")"
  [ "$before" != "$after" ] || { echo "FAIL: .env was rewritten in place, not replaced"; exit 0; }
  [ "$(ls -A "$tmp")" = ".env" ] || { echo "FAIL: extra files: $(ls -A "$tmp")"; exit 0; }
  echo PASS
'

t "set_env_var leaves .env untouched when it cannot write the new copy" '
  source "$WAFFLED" help >/dev/null 2>&1
  tmp="$(mktemp -d)"; ENV_FILE="$tmp/.env"
  printf "%s\n" "KEEP=1" "SECRET=old" > "$ENV_FILE"
  chmod 500 "$tmp"
  if set_env_var SECRET new 2>/dev/null; then chmod 700 "$tmp"; echo "FAIL: reported success"; exit 0; fi
  chmod 700 "$tmp"
  [ "$(cat "$ENV_FILE")" = "$(printf "%s\n" "KEEP=1" "SECRET=old")" ] || { echo "FAIL: .env changed: $(cat "$ENV_FILE")"; exit 0; }
  [ "$(ls -A "$tmp")" = ".env" ] || { echo "FAIL: extra files: $(ls -A "$tmp")"; exit 0; }
  echo PASS
'

echo
if [ "$fails" -gt 0 ]; then
  echo "$fails/$runs waffled test(s) FAILED"
  exit 1
fi
echo "all $runs waffled tests passed"
