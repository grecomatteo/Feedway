#!/usr/bin/env bats

load helpers

setup() {
  setup_workdir
  # the backup's folder in the test's directory, never /srv; no sudo for its owner
  printf 'IMAGE=ghcr.io/example/app\nIMAGE_TAG=v0.1.0\nPANEL_URL=http://localhost:3000\nBACKUP_DIR=%s\n' \
    "$INSTALL_BACKUP_DIR" >.env
  export INSTALL_SKIP_CHOWN=1
  mkdir -m 700 secrets
  for f in $(grep -oE '\./secrets/[A-Za-z0-9_.-]+' docker/compose.yml | sort -u); do
    printf 'not-a-real-secret' >"$f"
  done
}

teardown() {
  teardown_workdir
}

@test "update records previous tag and rolls back to it" {
  ./scripts/update.sh v0.2.0 >/dev/null
  [ "$(cat .state/previous_tag)" = "v0.1.0" ]
  grep -q '^IMAGE_TAG=v0.2.0$' .env
  [ "$(git describe --tags --exact-match)" = "v0.2.0" ]
  ./scripts/update.sh --rollback >/dev/null
  grep -q '^IMAGE_TAG=v0.1.0$' .env
  [ "$(git describe --tags --exact-match)" = "v0.1.0" ]
}

@test "update without argument picks the latest release tag" {
  ./scripts/update.sh >/dev/null
  grep -q '^IMAGE_TAG=v0.2.0$' .env
}

@test "migration runs before the services are recreated" {
  ./scripts/update.sh v0.2.0 >/dev/null
  migrate="$(grep -n 'run --rm --no-deps migrate' "$STUB_LOG" | head -1 | cut -d: -f1)"
  up="$(grep -n 'up -d --wait$' "$STUB_LOG" | head -1 | cut -d: -f1)"
  [ "$migrate" -lt "$up" ]
}

@test "the database is started before the migration, also after a down" {
  ./scripts/update.sh v0.2.0 >/dev/null
  postgres="$(grep -n 'up -d --wait --no-recreate postgres$' "$STUB_LOG" | head -1 | cut -d: -f1)"
  migrate="$(grep -n 'run --rm --no-deps migrate' "$STUB_LOG" | head -1 | cut -d: -f1)"
  [ -n "$postgres" ] && [ "$postgres" -lt "$migrate" ]
}

@test "a database that does not start puts the old version back" {
  STUB_POSTGRES_UP_FAILS=1 run ./scripts/update.sh v0.2.0
  [ "$status" -ne 0 ]
  grep -q '^IMAGE_TAG=v0.1.0$' .env
  ! grep -q 'run --rm --no-deps migrate' "$STUB_LOG"
}

@test "update refuses a dirty working tree" {
  touch untracked-change
  git add untracked-change
  run ./scripts/update.sh v0.2.0
  [ "$status" -ne 0 ]
  grep -q '^IMAGE_TAG=v0.1.0$' .env
}

@test "update failure prints rollback command and exits 1" {
  STUB_COMPOSE_UP_FAILS=1 run ./scripts/update.sh v0.2.0
  [ "$status" -eq 1 ]
  [[ "$output" == *"./scripts/update.sh --rollback"* ]]
  grep -q 'logs --tail 50 migrate web worker' "$STUB_LOG"
}

@test "a failed pull or migration puts the old version back and touches nothing running" {
  for failing in STUB_PULL_FAILS STUB_MIGRATE_FAILS; do
    env "$failing=1" ./scripts/update.sh v0.2.0 >/dev/null 2>&1 && return 1
    grep -q '^IMAGE_TAG=v0.1.0$' .env
    [ "$(git describe --tags --exact-match)" = "v0.1.0" ]
    [ ! -e .state/previous_tag ]
    # only the database may have been started (left as it was if running), nothing recreated
    run sh -c "grep ' up ' \"\$1\" | grep -v -- ' up -d --wait --no-recreate postgres\$'" _ "$STUB_LOG"
    [ "$status" -ne 0 ]
  done
  ./scripts/update.sh v0.2.0 >/dev/null
  [ "$(cat .state/previous_tag)" = "v0.1.0" ]
}

@test "a failed migration keeps the version recorded for a later rollback" {
  ./scripts/update.sh v0.2.0 >/dev/null
  git checkout -q -b next v0.2.0
  echo "0.3.0" >VERSION && git commit -q -am "release 0.3.0" && git tag v0.3.0
  git checkout -q v0.2.0
  STUB_MIGRATE_FAILS=1 run ./scripts/update.sh v0.3.0
  [ "$status" -eq 1 ]
  [[ "$output" == *"v0.2.0"* ]]
  grep -q '^IMAGE_TAG=v0.2.0$' .env
  [ "$(cat .state/previous_tag)" = "v0.1.0" ]
}

@test "rollback after a failed update returns to the previous tag" {
  STUB_COMPOSE_UP_FAILS=1 run ./scripts/update.sh v0.2.0
  ./scripts/update.sh --rollback >/dev/null
  grep -q '^IMAGE_TAG=v0.1.0$' .env
}

@test "rollback without a recorded previous tag fails clearly" {
  run ./scripts/update.sh --rollback
  [ "$status" -ne 0 ]
  [[ "$output" == *"versione precedente"* ]]
}

@test "update rejects an unknown tag" {
  run ./scripts/update.sh v9.9.9
  [ "$status" -ne 0 ]
}

@test "update refuses a release whose secrets are missing and changes nothing" {
  # v0.3.0 needs a secret that v0.1.0 (checked out) does not: the target's compose must count
  git checkout -q -b next v0.2.0
  printf '  extra_secret:\n    file: ./secrets/extra_secret\n' >>docker/compose.yml
  git commit -q -am "release 0.3.0" && git tag v0.3.0
  git checkout -q v0.1.0
  run ./scripts/update.sh v0.3.0
  [ "$status" -ne 0 ]
  [[ "$output" == *"extra_secret"* ]]
  grep -q '^IMAGE_TAG=v0.1.0$' .env
  [ "$(git describe --tags --exact-match)" = "v0.1.0" ]
  [ ! -e .state/previous_tag ]
  run grep -q ' pull' "$STUB_LOG"
  [ "$status" -ne 0 ]
  ./scripts/update.sh v0.2.0 >/dev/null
}

@test "an installation older than the public host still updates" {
  rm secrets/ts_public_authkey
  ./scripts/update.sh v0.2.0 >/dev/null
  [ "$(cat secrets/ts_public_authkey)" = "non-usata" ]
  [ "$(stat -c %a secrets/ts_public_authkey)" = "600" ]
}

@test "an installation older than the key rotation gets the placeholder files (D-35)" {
  rm secrets/app_encryption_keys secrets/better_auth_secrets
  ./scripts/update.sh v0.2.0 >/dev/null
  for f in app_encryption_keys better_auth_secrets; do
    grep -q '^# Vuoto' "secrets/$f"
    [ "$(stat -c %a "secrets/$f")" = "600" ]
  done
}

@test "update never overwrites the versions of a key being changed" {
  printf '2:nuova,1:vecchia' >secrets/app_encryption_keys
  ./scripts/update.sh v0.2.0 >/dev/null
  [ "$(cat secrets/app_encryption_keys)" = "2:nuova,1:vecchia" ]
}

@test "update refuses a release whose compose file cannot be read" {
  git checkout -q -b broken v0.2.0
  git rm -q docker/compose.yml && git commit -q -m "release 0.4.0" && git tag v0.4.0
  git checkout -q v0.1.0
  run ./scripts/update.sh v0.4.0
  [ "$status" -ne 0 ]
  [[ "$output" == *"compose.yml"* ]]
  grep -q '^IMAGE_TAG=v0.1.0$' .env
}

@test "update prints the bootstrap link when no platform admin exists" {
  run ./scripts/update.sh v0.2.0
  [ "$status" -eq 0 ]
  [[ "$output" == *"/attiva/link-di-prova"* ]]
  up="$(grep -n 'up -d --wait' "$STUB_LOG" | head -1 | cut -d: -f1)"
  link="$(grep -n 'cli bootstrap-link' "$STUB_LOG" | head -1 | cut -d: -f1)"
  [ "$up" -lt "$link" ]
}

@test "update stays quiet when the first account exists or the release has no command" {
  for case in exists missing; do
    STUB_BOOTSTRAP="$case" run ./scripts/update.sh v0.2.0
    [ "$status" -eq 0 ]
    [[ "$output" != *"/attiva/"* ]]
    [[ "$output" != *"Attenzione"* ]]
  done
}

@test "a failed bootstrap link warns but the update still succeeds" {
  STUB_BOOTSTRAP=broken run ./scripts/update.sh v0.2.0
  [ "$status" -eq 0 ]
  [[ "$output" == *"cli bootstrap-link"* ]]
  grep -q '^IMAGE_TAG=v0.2.0$' .env
}

@test "update asks the agency name once when it is missing" {
  # script(1) gives the update a terminal, as on the server
  printf 'Agenzia Bianchi\n' | script -qec "./scripts/update.sh v0.2.0" /dev/null >/dev/null
  grep -q '^BOOTSTRAP_ORGANIZATION_NAME=Agenzia Bianchi$' .env
  # a second update from a terminal with nothing to type: it would stop at the question
  script -qec "./scripts/update.sh v0.2.0" /dev/null </dev/null >/dev/null
  [ "$(grep -c '^BOOTSTRAP_ORGANIZATION_NAME=' .env)" -eq 1 ]
  grep -q '^BOOTSTRAP_ORGANIZATION_NAME=Agenzia Bianchi$' .env
}

@test "the first update from an old release works when the new release is checked out first" {
  # the old update.sh has no link step: the instructions check out the release, then update
  git checkout -q v0.2.0
  run ./scripts/update.sh v0.2.0
  [ "$status" -eq 0 ]
  [ "$(cat .state/previous_tag)" = "v0.1.0" ]
  [[ "$output" == *"/attiva/link-di-prova"* ]]
}

@test "update without a terminal does not ask the agency name" {
  ./scripts/update.sh v0.2.0 </dev/null >/dev/null
  ! grep -q '^BOOTSTRAP_ORGANIZATION_NAME=' .env || false
}

@test "update survives the checkout replacing the script while it runs" {
  # v0.3.0 ships a different update.sh: git writes it as a new file, bash keeps reading the old one
  git checkout -q main
  printf '#!/usr/bin/env bash\necho "script sostituito"; exit 0\n%s\n' "$(head -c 4000 /dev/zero | tr '\0' '#')" >scripts/update.sh
  git commit -qam "release 0.3.0" && git tag v0.3.0 && git push -q origin v0.3.0
  git checkout -q v0.1.0
  run ./scripts/update.sh v0.3.0
  [ "$status" -eq 0 ]
  [[ "$output" == *"Aggiornato a v0.3.0."* ]]
  [[ "$output" != *"script sostituito"* ]]
}

@test "update to a release with the backup prepares its folder in .env" {
  ./scripts/update.sh v0.2.0 >/dev/null 2>&1
  [ -d "$INSTALL_BACKUP_DIR" ]
  grep -q "^BACKUP_DIR=$INSTALL_BACKUP_DIR\$" .env
}

@test "update to a release with the backup writes its secret from the password of postgres" {
  rm secrets/database_backup_url
  printf 'segreta-di-prova' >secrets/postgres_password
  ./scripts/update.sh v0.2.0 >/dev/null 2>&1
  [ "$(cat secrets/database_backup_url)" = "postgres://postgres:segreta-di-prova@postgres:5432/app" ]
  [ "$(stat -c %a secrets/database_backup_url)" = "600" ]
  # never on a command line
  run grep -q 'segreta-di-prova' "$STUB_LOG"
  [ "$status" -ne 0 ]
}

@test "update to a release without the backup leaves .env as it is" {
  git checkout -q main
  sed -i '/^  backup:$/,/^$/d' docker/compose.yml
  ! grep -q '^  backup:' docker/compose.yml
  git commit -qam "release 0.3.0" && git tag v0.3.0
  git checkout -q v0.1.0
  sed -i '/^BACKUP_DIR=/d' .env
  ./scripts/update.sh v0.3.0 >/dev/null 2>&1
  ! grep -q '^BACKUP_DIR=' .env
}

# D-38: the image must be the one the release workflow built from the tag
attested_release() {
  git checkout -q main
  echo "0.17.0" >VERSION && git add -A && git commit -q -m "release 0.17.0" && git tag v0.17.0
  git checkout -q v0.1.0
}

@test "an attested release is checked against the commit of its tag, by digest" {
  attested_release
  ./scripts/update.sh v0.17.0 >/dev/null
  commit="$(git rev-parse 'v0.17.0^{commit}')"
  grep -q "verify-attestation --type slsaprovenance1" "$STUB_LOG"
  grep -q -- "--certificate-github-workflow-sha $commit" "$STUB_LOG"
  grep -q "ghcr.io/example/app@sha256:aaaa" "$STUB_LOG"
  grep -q '^IMAGE_TAG=v0.17.0$' .env
}

@test "an image without a valid attestation is refused and nothing changes" {
  attested_release
  STUB_COSIGN=fails run ./scripts/update.sh v0.17.0
  [ "$status" -ne 0 ]
  [[ "$output" == *"attestazione"* ]]
  grep -q '^IMAGE_TAG=v0.1.0$' .env
  [ "$(git describe --tags --exact-match)" = "v0.1.0" ]
  ! grep -q "compose.* pull" "$STUB_LOG"
}

@test "an image missing from the registry is refused and nothing changes" {
  attested_release
  STUB_DIGEST= run ./scripts/update.sh v0.17.0
  [ "$status" -ne 0 ]
  [[ "$output" == *"Non trovo l'immagine"* ]]
  grep -q '^IMAGE_TAG=v0.1.0$' .env
}

@test "a tag moved between the check and the pull puts the old version back" {
  attested_release
  STUB_PULLED_DIGEST="sha256:$(printf 'b%.0s' {1..64})" run ./scripts/update.sh v0.17.0
  [ "$status" -ne 0 ]
  [[ "$output" == *"non è quella controllata"* ]]
  grep -q '^IMAGE_TAG=v0.1.0$' .env
  ! grep -q "up -d --wait" "$STUB_LOG"
}

@test "a release older than the attestations is installed without the check (a rollback)" {
  ./scripts/update.sh v0.2.0 >/dev/null
  ! grep -q "verify-attestation" "$STUB_LOG"
}

@test "FEEDWAY_UNVERIFIED_IMAGE skips the check for that tag only" {
  attested_release
  FEEDWAY_UNVERIFIED_IMAGE=v0.17.0 STUB_COSIGN=fails run ./scripts/update.sh v0.17.0
  [ "$status" -eq 0 ]
  [[ "$output" == *"FEEDWAY_UNVERIFIED_IMAGE"* ]]
  git checkout -q v0.1.0 && sed -i 's/^IMAGE_TAG=.*/IMAGE_TAG=v0.1.0/' .env
  FEEDWAY_UNVERIFIED_IMAGE=v0.16.0 STUB_COSIGN=fails run ./scripts/update.sh v0.17.0
  [ "$status" -ne 0 ]
}

@test "a tag not shaped vX.Y.Z is checked, never let through" {
  git checkout -q main && git tag 0.18.0 && git checkout -q v0.1.0
  STUB_COSIGN=fails run ./scripts/update.sh 0.18.0
  [ "$status" -ne 0 ]
  grep -q "verify-attestation" "$STUB_LOG"
}

@test "cosign reads the docker login of this user, as this user" {
  attested_release
  export DOCKER_CONFIG="$work/../docker-config-$$"
  mkdir -p "$DOCKER_CONFIG" && printf '{"auths":{}}' >"$DOCKER_CONFIG/config.json"
  ./scripts/update.sh v0.17.0 >/dev/null
  grep -q -- "--user $(id -u):$(id -g) .*-v $DOCKER_CONFIG/config.json:/docker-config/config.json:ro" "$STUB_LOG"
  rm -rf "$DOCKER_CONFIG"
}

@test "an installation without a domain gets the tunnel's placeholder and no tunnel" {
  rm secrets/cloudflared_credentials
  ./scripts/update.sh v0.2.0 >/dev/null
  [ "$(cat secrets/cloudflared_credentials)" = "non-usata" ]
  ! grep -q 'ingress validate' "$STUB_LOG" || false
  [ ! -e .state/cloudflared/config.yml ]
}

@test "with a domain the update writes the release's tunnel rules and checks them first" {
  printf 'FEEDWAY_DOMAIN=esempio.it\nPANEL_URL=https://app.esempio.it\nPUBLIC_URL=https://pub.esempio.it\nCLOUDFLARED_TUNNEL_ID=6ff42ae2-765d-4adf-8112-31c55c1551ef\n' >>.env
  ./scripts/update.sh v0.2.0 >/dev/null
  grep -q '"hostname": "app.esempio.it"' .state/cloudflared/config.yml
  check="$(grep -n 'ingress validate' "$STUB_LOG" | head -1 | cut -d: -f1)"
  migrate="$(grep -n 'run --rm --no-deps migrate' "$STUB_LOG" | head -1 | cut -d: -f1)"
  [ -n "$check" ] && [ "$check" -lt "$migrate" ]
  # recreated after the others: the running tunnel keeps the old rules otherwise
  recreate="$(grep -n 'up -d --wait --force-recreate cloudflared' "$STUB_LOG" | head -1 | cut -d: -f1)"
  [ -n "$recreate" ] && [ "$migrate" -lt "$recreate" ]
}

@test "with a domain and a broken tunnel id the update changes nothing" {
  printf 'FEEDWAY_DOMAIN=esempio.it\nPANEL_URL=https://app.esempio.it\nPUBLIC_URL=https://pub.esempio.it\nCLOUDFLARED_TUNNEL_ID=x\n' >>.env
  run ./scripts/update.sh v0.2.0
  [ "$status" -ne 0 ]
  grep -q '^IMAGE_TAG=v0.1.0$' .env
  ! grep -q 'pull' "$STUB_LOG" || false
}
