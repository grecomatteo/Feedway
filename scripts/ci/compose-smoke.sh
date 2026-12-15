#!/usr/bin/env bash
# shellcheck disable=SC2317,SC2329  # functions are called through check and trap
# Smoke test of the production compose stack. Needs the image: docker build -f docker/Dockerfile -t app:ci .
# Runs in a temporary project directory, so a real ./secrets is never touched.
set -uo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
work="$(mktemp -d)"
project="feedway-smoke"
export IMAGE="${IMAGE:-app}" IMAGE_TAG="${IMAGE_TAG:-ci}" PANEL_URL="http://localhost:3000" META_MODE=mock
# the public host's entry (plan 04 Task 11), published by compose.ci.yml on 127.0.0.1:3001
export PUBLIC_URL="http://media.localhost:3001"
# the nightly backup (plan 11): a folder of the test, the public half of a key of the test
export BACKUP_DIR="$work/backups"
mkdir -m 777 "$BACKUP_DIR"
BACKUP_AGE_RECIPIENT="$(age-keygen 2>/dev/null | sed -n 's/^# public key: //p')"
export BACKUP_AGE_RECIPIENT

check_policy() { "$repo/scripts/ci/compose-policy.sh"; }

failed=0
pass() { echo "PASS $1"; }
fail() { echo "FAIL $1"; failed=1; }
check() { # check <name> <command...>
  local name="$1"
  shift
  if "$@"; then pass "$name"; else fail "$name"; fi
}

dc() {
  docker compose --project-directory "$work" -p "$project" \
    -f "$work/docker/compose.yml" -f "$work/docker/compose.ci.yml" "$@"
}

cleanup() {
  dc down --volumes --remove-orphans >/dev/null 2>&1
  [ ! -d "$work/install" ] || in_install down --volumes --remove-orphans >/dev/null 2>&1
  docker rmi "${IMAGE}:ci-next" >/dev/null 2>&1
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
printf 'postgres://postgres:%s@postgres:5432/app' "$postgres_pw" >"$work/secrets/database_backup_url"
openssl rand -base64 32 | tr -d '\n' >"$work/secrets/app_encryption_key"
openssl rand -base64 32 | tr -d '\n' >"$work/secrets/better_auth_secret"
printf 'tskey-not-used-in-ci' >"$work/secrets/ts_authkey"
printf 'non-usata' >"$work/secrets/ts_public_authkey"
printf '# vuoto\n' >"$work/secrets/app_encryption_keys"
printf '# vuoto\n' >"$work/secrets/better_auth_secrets"
chmod 644 "$work"/secrets/*

ready() { [ "$(curl -fsS http://127.0.0.1:3000/api/ready 2>/dev/null)" = '{"db":"ok","queue":"ok"}' ]; }

stack_healthy() {
  timeout 180 docker compose --project-directory "$work" -p "$project" \
    -f "$work/docker/compose.yml" -f "$work/docker/compose.ci.yml" up -d --wait >&2 && ready
}
check "compose keeps its hardening" check_policy
check "stack becomes healthy" stack_healthy
if [ "$failed" -ne 0 ]; then
  dc logs --no-color --tail 60 >&2
  exit 1
fi

not_root() {
  local uid
  for svc in web worker mcp backup; do
    uid="$(dc exec -T "$svc" id -u)" || return 1
    [ "$uid" != "0" ] || return 1
  done
}
check "containers run as non-root" not_root

readonly_fs() { ! dc exec -T web touch /app/x 2>/dev/null; }
check "root filesystem is read-only" readonly_fs

# A fresh media volume takes the owner of /media in the image: the app user must be able to write.
media_writable() {
  for svc in web worker; do
    dc exec -T "$svc" sh -c 'mkdir -p /media/.smoke && rmdir /media/.smoke' || return 1
  done
}
check "media volume is writable by the app user" media_writable

# On its own port only robots.txt and /m/ answer, whatever Host says; the panel answers no /m/.
public_entry() {
  local headers
  # only Facebook's link previews may read the links' pages (prova 0.20.0, C.4.4)
  [ "$(curl -fsS http://127.0.0.1:3001/robots.txt)" = "$(printf 'User-agent: facebookexternalhit\nAllow: /share/\nAllow: /carica/\nAllow: /m/\nDisallow: /\n\nUser-agent: *\nDisallow: /')" ] &&
    [ "$(curl -s -o /dev/null -w '%{http_code}' -H 'Host: localhost:3000' http://127.0.0.1:3001/api/ready)" = 404 ] &&
    [ "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:3001/m/$(printf 'a%.0s' $(seq 1 32)).jpg")" = 404 ] &&
    [ "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:3000/m/$(printf 'a%.0s' $(seq 1 32)).jpg")" = 404 ] &&
    # the headers whole first: `grep -q` stops at the match and, with pipefail, curl's broken
    # pipe on the lines after it made this check fail now and then
    headers="$(curl -fsS -D - -o /dev/null http://127.0.0.1:3000/api/health)" &&
    grep -qi '^x-robots-tag: noindex' <<<"$headers"
}
check "public entry serves only the public host" public_entry

# The MCP server (plan 10 Task M3): its metadata names the public address, a call without a
# token is refused with the way to the metadata, and nothing else answers. Asked from inside its
# container: its networks are internal, so no port of the host reaches it.
mcp_get() { # mcp_get <path> [method]: status, a newline, the www-authenticate header, the body
  dc exec -T mcp node -e "
    const [path, method] = process.argv.slice(1)
    fetch('http://127.0.0.1:3100' + path, method === 'POST'
      ? { method, headers: { 'content-type': 'application/json' }, body: '{}' } : {})
      .then(async (r) => console.log(r.status + '\\n' + (r.headers.get('www-authenticate') ?? '') + '\\n' + (await r.text())))
      .catch(() => process.exit(1))" "$1" "${2:-GET}"
}
mcp_entry() {
  local meta call other
  meta="$(mcp_get /.well-known/oauth-protected-resource/mcp)" &&
    [ "$(head -n 1 <<<"$meta")" = 200 ] &&
    grep -q '"resource":"http://media.localhost:3001/mcp"' <<<"$meta" &&
    call="$(mcp_get /mcp POST)" &&
    [ "$(head -n 1 <<<"$call")" = 401 ] &&
    grep -q '^Bearer .*resource_metadata=' <<<"$call" &&
    other="$(mcp_get /api/ready)" &&
    [ "$(head -n 1 <<<"$other")" = 404 ]
}
check "MCP server answers only for agents" mcp_entry

# A backup asked for (as «Fai un backup adesso» does) ends with an encrypted copy in BACKUP_DIR
# and its row: the image's pg_dump, pg_restore and age, the test restore, as `postgres`.
backup_on_request() {
  local status="" file
  dc exec -T postgres psql -U postgres -d app -qc \
    "insert into backup_requests (id, requested_at) values (gen_random_uuid(), now())" || return 1
  for _ in $(seq 1 60); do
    status="$(dc exec -T postgres psql -U postgres -d app -tAc \
      "select status || ':' || coalesce(verified::text, 'null') from backup_runs where kind = 'requested' order by started_at desc limit 1")"
    case "$status" in ok:* | failed:*) break ;; esac
    sleep 5
  done
  if [ "$status" != "ok:true" ]; then
    echo "backup: '$status'" >&2
    dc exec -T postgres psql -U postgres -d app -c "select kind, status, error_code, error_text from backup_runs" >&2
    dc logs --no-color --tail 40 backup >&2
    return 1
  fi
  file="$(find "$BACKUP_DIR/daily" -name 'feedway-*.dump.age' | head -n 1)"
  [ -n "$file" ] && [ "$(head -c 21 "$file")" = "age-encryption.org/v1" ] &&
    [ -s "$BACKUP_DIR/last_success" ] && [ -z "$(ls -A "$BACKUP_DIR/.tmp")" ]
}
check "backup on request writes an encrypted copy" backup_on_request

edge_net="${project}_edge"
no_postgres_from_edge() {
  ! docker run --rm --network "$edge_net" --entrypoint getent "${IMAGE}:${IMAGE_TAG}" hosts postgres >/dev/null 2>&1
}
check "postgres is not reachable from edge" no_postgres_from_edge

worker_without_edge() {
  local nets
  nets="$(docker inspect --format '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' "$(dc ps -q worker)")" || return 1
  case "$nets" in *edge*) return 1 ;; esac
  ! dc exec -T worker node -e "require('dns').lookup('tailscale', (e) => process.exit(e ? 1 : 0))" 2>/dev/null
}
check "worker has no access to edge" worker_without_edge

mcp_without_edge() {
  local nets
  nets="$(docker inspect --format '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' "$(dc ps -q mcp)")" || return 1
  case "$nets" in *edge* | *egress* | *public*) return 1 ;; esac
  # no way out: the same request the worker makes to Meta fails here
  ! dc exec -T mcp node -e "fetch('https://graph.facebook.com', { signal: AbortSignal.timeout(5000) }).then(() => process.exit(0), () => process.exit(1))" 2>/dev/null
}
check "MCP server has no access to edge or internet" mcp_without_edge

failed_migration_keeps_web() {
  local before after secret="$work/secrets/database_migrator_url" backup
  before="$(dc ps -q web)"
  docker tag "${IMAGE}:${IMAGE_TAG}" "${IMAGE}:ci-next"
  backup="$(cat "$secret")"
  printf 'postgres://app_migrator:wrong@postgres:5432/app' >"$secret"
  # The update procedure runs the migration first: compose would otherwise recreate web before
  # migrate has finished (verified with Compose v5), which defeats the point.
  local code=0
  IMAGE_TAG=ci-next timeout 120 docker compose --project-directory "$work" -p "$project" \
    -f "$work/docker/compose.yml" -f "$work/docker/compose.ci.yml" run --rm --no-deps migrate >/dev/null 2>&1 || code=$?
  printf '%s' "$backup" >"$secret"
  [ "$code" -ne 0 ] || return 1
  after="$(dc ps -q web)"
  [ "$before" = "$after" ] && ready
}
check "failed migration keeps previous web running" failed_migration_keeps_web

in_install() { # docker compose in the directory install_from_scratch installs into
  (cd "$work/install" && COMPOSE_FILE=docker/compose.yml:docker/compose.ci.yml \
    env -u BACKUP_DIR -u BACKUP_AGE_RECIPIENT docker compose --project-directory . "$@")
}

install_from_scratch() {
  local dir="$work/install" status=0 output="$work/install.log" name="L'Agenzia d'Prova"
  dc down --volumes --remove-orphans >/dev/null 2>&1
  mkdir "$dir"
  cp -r "$repo/scripts" "$repo/docker" "$dir/"
  (
    cd "$dir" || exit 1
    git init -q . && git add -A && git -c user.email=ci@example.invalid -c user.name=ci commit -qm smoke
    INSTALL_NONINTERACTIVE=1 INSTALL_SKIP_TAILSCALE=1 INSTALL_OWNER_EMAIL=owner@example.invalid \
      INSTALL_ORGANIZATION_NAME="$name" \
      INSTALL_IMAGE="$IMAGE" INSTALL_IMAGE_TAG="$IMAGE_TAG" INSTALL_AGE_KEY_OUT="$work/age.key" \
      INSTALL_BACKUP_DIR="$work/install-backups" \
      env -u BACKUP_DIR -u BACKUP_AGE_RECIPIENT ./scripts/install.sh >"$output" 2>&1
  ) || status=1
  cat "$output" >&2
  # the link of the first account, and the agency name as the containers read it from .env
  [ "$status" -eq 0 ] && ready &&
    grep -q 'http://localhost:3000/attiva/' "$output" &&
    [ "$(in_install run --rm --no-deps -T --entrypoint printenv worker BOOTSTRAP_ORGANIZATION_NAME)" = "$name" ]
}
check "install from scratch" install_from_scratch

# A full restore (plan 11 Task 2) on the installation just made: a person and a library file
# before the copy, another person after it; restore.sh with the private key on stdin checks the
# keys of secrets/ on the copy, brings back the first two, not the third, and the panel is ready.
in_install_psql() { in_install exec -T postgres psql -U postgres -d app -tAq -c "$1"; }
restore_from_copy() {
  local key="0193a1b2-0000-7000-8000-0000000000ab" status="" output="$work/restore.log" code=0
  local file="/media/org/$key/media/m/original.jpg"
  in_install_psql "insert into users (id, name, email) values (gen_random_uuid(), 'Prima', 'prima@example.invalid')" || return 1
  in_install exec -T worker sh -c "mkdir -p /media/org/$key/media/m && printf '%s\\nfoto-di-prova' '{\"contentType\":\"image/jpeg\"}' >$file" || return 1
  in_install_psql "insert into backup_requests (id, requested_at) values (gen_random_uuid(), now())" || return 1
  for _ in $(seq 1 60); do
    status="$(in_install_psql "select status || ':' || coalesce(error_code, '') from backup_runs where kind = 'requested' order by started_at desc limit 1")"
    case "$status" in ok:* | failed:*) break ;; esac
    sleep 5
  done
  if [ "${status%%:*}" != ok ]; then
    echo "restore: the copy before it is '$status'" >&2
    in_install logs --no-color --tail 40 backup >&2
    return 1
  fi
  [ -s "$work/install-backups/library/index.json" ] || { echo "restore: no library copy" >&2; return 1; }
  in_install_psql "insert into users (id, name, email) values (gen_random_uuid(), 'Dopo', 'dopo@example.invalid')" || return 1
  in_install exec -T worker rm -f "$file" || return 1
  (
    cd "$work/install" || exit 1
    COMPOSE_FILE=docker/compose.yml:docker/compose.ci.yml FEEDWAY_TEST_RESTORE_CONFIRM=RIPRISTINA \
      env -u BACKUP_DIR -u BACKUP_AGE_RECIPIENT ./scripts/restore.sh <"$work/age.key" >"$output" 2>&1
  ) || code=$?
  cat "$output" >&2
  [ "$code" -eq 0 ] && ready &&
    [ "$(in_install_psql "select count(*) from users where email = 'prima@example.invalid'")" = 1 ] &&
    [ "$(in_install_psql "select count(*) from users where email = 'dopo@example.invalid'")" = 0 ] &&
    in_install exec -T worker grep -q 'foto-di-prova' "$file" &&
    # the keys of secrets/ checked on the copy for real, not skipped (review 11, point 1)
    ! grep -q 'non sono riuscito a controllare le chiavi' "$output" &&
    # the key never in the output
    ! grep -q 'AGE-SECRET-KEY' "$output"
}
check "restore from an earlier copy" restore_from_copy
in_install down --volumes --remove-orphans >/dev/null 2>&1

exit "$failed"
