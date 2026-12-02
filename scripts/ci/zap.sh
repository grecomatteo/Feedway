#!/usr/bin/env bash
# shellcheck disable=SC2317,SC2329  # cleanup is called through trap
# The weekly ZAP «baseline» scan (plan 11 Task 6, scelta 9): the production compose stack, then
# ZAP's passive scan of the panel and of the public entry, without signing in. A warning that is
# not in scripts/ci/zap-rules.tsv fails the job. Needs the image (docker build -f
# docker/Dockerfile -t app:ci .). Writes the reports in ZAP_OUT_DIR (default: ./zap).
set -uo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
work="$(mktemp -d)"
project="feedway-zap"
out="$(realpath -m "${ZAP_OUT_DIR:-zap}")"
# ZAP 2.17.0, pinned by digest like every image of the stack
zap="zaproxy/zap-stable@sha256:9624669db72f54d86c4b46a7064518bd9bf79d8c61a4c31befa9923489f328af"
export IMAGE="${IMAGE:-app}" IMAGE_TAG="${IMAGE_TAG:-ci}" META_MODE=mock
export PANEL_URL="http://localhost:3000" PUBLIC_URL="http://127.0.0.1:3001"

dc() {
  docker compose --project-directory "$work" -p "$project" \
    -f "$work/docker/compose.yml" -f "$work/docker/compose.ci.yml" "$@"
}

cleanup() {
  dc down --volumes --remove-orphans >/dev/null 2>&1
  rm -rf "$work"
}
trap cleanup EXIT

cp -r "$repo/docker" "$work/docker"
mkdir -m 700 "$work/secrets"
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
openssl rand -base64 32 | tr -d '\n' >"$work/secrets/app_encryption_key"
openssl rand -base64 32 | tr -d '\n' >"$work/secrets/better_auth_secret"
printf 'tskey-not-used-in-ci' >"$work/secrets/ts_authkey"
printf 'non-usata' >"$work/secrets/ts_public_authkey"
printf '# vuoto\n' >"$work/secrets/app_encryption_keys"
printf '# vuoto\n' >"$work/secrets/better_auth_secrets"
chmod 644 "$work"/secrets/*

if ! timeout 300 docker compose --project-directory "$work" -p "$project" \
  -f "$work/docker/compose.yml" -f "$work/docker/compose.ci.yml" up -d --wait; then
  dc logs --no-color --tail 80 >&2
  exit 1
fi

# ZAP runs as its own user: the folder of the reports must be writable by it
mkdir -p "$out" && chmod 777 "$out"
cp "$repo/scripts/ci/zap-rules.tsv" "$out/rules.tsv"

failed=0
scan() { # scan <name> <url>
  local code=0
  docker run --rm --network host -v "$out:/zap/wrk:rw" "$zap" \
    zap-baseline.py -t "$2" -c rules.tsv -m 2 \
    -r "zap-$1.html" -w "zap-$1.md" -J "zap-$1.json" || code=$?
  # 0: nothing; 1: a FAIL rule; 2: a warning; anything else: ZAP itself failed
  echo "ZAP $1: uscita $code"
  [ "$code" -eq 0 ] || failed=1
}
scan pannello "$PANEL_URL/"
scan pubblico "$PUBLIC_URL/robots.txt"

exit "$failed"
