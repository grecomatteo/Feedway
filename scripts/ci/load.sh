#!/usr/bin/env bash
# shellcheck disable=SC2317,SC2329  # cleanup is called through trap
# The weekly load test (plan 11 Task 6): the production compose stack with the VPS's limits, the
# fake Graph API on this machine with Meta's answer times, then tools/load fills and measures.
# Needs the image (docker build -f docker/Dockerfile -t app:ci .), pnpm install and Chromium.
# Writes load-results.json and load-results.md in LOAD_OUT_DIR (default: the current folder).
# Runs in a temporary project directory, so a real ./secrets is never touched.
set -uo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
work="$(mktemp -d)"
project="feedway-load"
out="$(realpath "${LOAD_OUT_DIR:-.}")"
agencies="${LOAD_AGENCIES:-50}"
export IMAGE="${IMAGE:-app}" IMAGE_TAG="${IMAGE_TAG:-ci}" META_MODE=mock
export PANEL_URL="http://localhost:3000"
# loopback, so the fake Graph API downloads the photos from the public entry as Meta would
export PUBLIC_URL="http://127.0.0.1:3001"
export LOAD_MEDIA_DIR="$work/media"
mock_pid=""

dc() {
  docker compose --project-directory "$work" -p "$project" \
    -f "$work/docker/compose.yml" -f "$work/docker/compose.ci.yml" -f "$work/docker/compose.load.yml" "$@"
}

cleanup() {
  [ -z "$mock_pid" ] || kill "$mock_pid" 2>/dev/null
  dc down --volumes --remove-orphans >/dev/null 2>&1
  # the worker's files belong to the container's user
  docker run --rm -v "$work:/work" --entrypoint rm "${IMAGE}:${IMAGE_TAG}" -rf /work/media >/dev/null 2>&1
  rm -rf "$work"
}
trap cleanup EXIT

cp -r "$repo/docker" "$work/docker"
mkdir -m 700 "$work/secrets"
mkdir -m 777 "$LOAD_MEDIA_DIR"
rand() { openssl rand -hex 16; }
postgres_pw="$(rand)" migrator_pw="$(rand)" runtime_pw="$(rand)"
printf '%s' "$postgres_pw" >"$work/secrets/postgres_password"
printf '%s' "$migrator_pw" >"$work/secrets/db_migrator_password"
printf '%s' "$runtime_pw" >"$work/secrets/db_runtime_password"
printf 'postgres://app_runtime:%s@postgres:5432/app' "$runtime_pw" >"$work/secrets/database_url"
printf 'postgres://app_migrator:%s@postgres:5432/app' "$migrator_pw" >"$work/secrets/database_migrator_url"
# the nightly backup of the stack (plan 11 Task 1): it runs here too, idle. The public half of
# a key made for the tests only: what it would encrypt is never read
printf 'postgres://postgres:%s@postgres:5432/app' "$postgres_pw" >"$work/secrets/database_backup_url"
export BACKUP_DIR="$work/backups"
mkdir -m 777 "$BACKUP_DIR"
export BACKUP_AGE_RECIPIENT=age1yasssj7zt8dehdy4fz79qm6fuc77mgdfsgg9j52nuu4fdgz7qscsfhv5w0
encryption_key="$(openssl rand -base64 32 | tr -d '\n')"
printf '%s' "$encryption_key" >"$work/secrets/app_encryption_key"
openssl rand -base64 32 | tr -d '\n' >"$work/secrets/better_auth_secret"
printf 'tskey-not-used-in-ci' >"$work/secrets/ts_authkey"
printf 'non-usata' >"$work/secrets/ts_public_authkey"
printf '# vuoto\n' >"$work/secrets/app_encryption_keys"
printf '# vuoto\n' >"$work/secrets/better_auth_secrets"
chmod 644 "$work"/secrets/*

# reachable from the containers through host.docker.internal (compose.load.yml)
META_MOCK_HOST=0.0.0.0 META_MOCK_PORT=4010 META_MOCK_LATENCY=meta \
  META_MOCK_LOAD_AGENCIES="$agencies" META_MOCK_LOAD_PAGES=20 \
  node "$repo/tools/meta-mock/src/main.ts" &
mock_pid=$!
# a busy port or a broken mock would otherwise show up much later, as a seeding error
for _ in $(seq 30); do
  curl -s -o /dev/null "http://127.0.0.1:4010/" && break
  kill -0 "$mock_pid" 2>/dev/null || { echo "il finto Graph API non è partito" >&2; exit 1; }
  sleep 1
done

if ! timeout 300 docker compose --project-directory "$work" -p "$project" \
  -f "$work/docker/compose.yml" -f "$work/docker/compose.ci.yml" -f "$work/docker/compose.load.yml" \
  up -d --wait; then
  dc logs --no-color --tail 80 >&2
  exit 1
fi

code=0
(
  cd "$repo/tools/load" &&
    LOAD_ADMIN_URL="postgres://postgres:${postgres_pw}@127.0.0.1:5432/app" \
      LOAD_RUNTIME_URL="postgres://app_runtime:${runtime_pw}@127.0.0.1:5432/app" \
      APP_ENCRYPTION_KEY="$encryption_key" LOAD_MEDIA_ROOT="$LOAD_MEDIA_DIR" \
      META_MOCK_URL="http://127.0.0.1:4010" LOAD_DOCKER_PROJECT="$project" \
      LOAD_AGENCIES="$agencies" LOAD_OUT_DIR="$out" \
      pnpm start
) || code=$?

if [ "$code" -ne 0 ]; then
  echo "--- ultimi log di web e worker ---" >&2
  dc logs --no-color --tail 120 web worker >&2
fi
exit "$code"
