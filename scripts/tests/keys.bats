#!/usr/bin/env bats
# keys.sh (review 11, point 1): the keys of secrets/ out as one block and back in, unchanged,
# never over different keys without --replace.

load helpers

key() { openssl rand -base64 32 | tr -d '\n'; }

setup() {
  setup_workdir
  recipient="age1$(printf 'q%.0s' $(seq 58))"
  printf 'IMAGE=ghcr.io/example/app\nIMAGE_TAG=v0.1.0\nPANEL_URL=https://pannello.example.ts.net\nBACKUP_AGE_RECIPIENT=%s\n' "$recipient" >.env
  mkdir -p secrets
  printf '%s' "$(key)" >secrets/app_encryption_key
  printf '2:%s,1:%s\n' "$(key)" "$(key)" >secrets/app_encryption_keys
  printf '%s' "$(key)" >secrets/better_auth_secret
  printf '# Vuoto\n' >secrets/better_auth_secrets
  printf 'non-una-chiave' >secrets/postgres_password
  block="$work/../block-$$.txt"
  export INSTALL_SKIP_CHOWN=1
}

teardown() {
  rm -f "$block"
  teardown_workdir
}

@test "export prints one block with the four key files and nothing else" {
  ./scripts/keys.sh export >"$block" 2>/dev/null
  grep -q '^feedway-keys-v1$' "$block"
  grep -q '^fine$' "$block"
  grep -q 'https://pannello.example.ts.net' "$block"
  [ "$(grep -c '^app_encryption_key \|^app_encryption_keys \|^better_auth_secret \|^better_auth_secrets ' "$block")" -eq 4 ]
  run grep -q 'postgres_password\|non-una-chiave' "$block"
  [ "$status" -ne 0 ]
}

@test "import on a new server puts the same files back, byte for byte" {
  ./scripts/keys.sh export >"$block" 2>/dev/null
  cp -r secrets "$work/../saved-$$"
  rm -rf secrets
  printf 'IMAGE=ghcr.io/example/app\n' >.env
  run ./scripts/keys.sh import <"$block"
  [ "$status" -eq 0 ]
  for f in app_encryption_key app_encryption_keys better_auth_secret better_auth_secrets; do
    cmp "secrets/$f" "$work/../saved-$$/$f"
    [ "$(stat -c %a "secrets/$f")" = 600 ]
  done
  [ "$(stat -c %a secrets)" = 700 ]
  rm -rf "$work/../saved-$$"
  # the public key of the backups too, so that install.sh does not make a new pair
  grep -qx "BACKUP_AGE_RECIPIENT=$recipient" .env
  # the same block again: nothing to replace
  run ./scripts/keys.sh import <"$block"
  [ "$status" -eq 0 ]
  run ls -d secrets/replaced-*
  [ "$status" -ne 0 ]
}

@test "import over different keys stops without --replace, and keeps them aside with it" {
  ./scripts/keys.sh export >"$block" 2>/dev/null
  saved="$(cat secrets/app_encryption_key)"
  # install.sh on a new VPS made keys of its own
  fresh="$(key)"
  printf '%s' "$fresh" >secrets/app_encryption_key
  run ./scripts/keys.sh import <"$block"
  [ "$status" -ne 0 ]
  [[ "$output" == *"--replace"* ]]
  [ "$(cat secrets/app_encryption_key)" = "$fresh" ]
  run ./scripts/keys.sh import --replace <"$block"
  [ "$status" -eq 0 ]
  [ "$(cat secrets/app_encryption_key)" = "$saved" ]
  [ "$(cat secrets/replaced-*/app_encryption_key)" = "$fresh" ]
  # only what changed is kept aside
  [ "$(find secrets/replaced-* -type f | wc -l)" -eq 1 ]
}

@test "import refuses a cut or altered block and changes nothing" {
  ./scripts/keys.sh export >"$block" 2>/dev/null
  before="$(cat secrets/app_encryption_key)"
  run ./scripts/keys.sh import --replace < <(grep -v '^fine$' "$block")
  [ "$status" -ne 0 ]
  [[ "$output" == *"incolla tutto il blocco"* ]]
  run ./scripts/keys.sh import --replace < <(grep -v '^better_auth_secrets ' "$block")
  [ "$status" -ne 0 ]
  [[ "$output" == *"manca better_auth_secrets"* ]]
  run ./scripts/keys.sh import --replace < <(sed 's/^app_encryption_key .*/app_encryption_key YWJj/' "$block")
  [ "$status" -ne 0 ]
  [[ "$output" == *"32 byte"* ]]
  run ./scripts/keys.sh import --replace < <(sed "s/^app_encryption_keys .*/app_encryption_keys $(printf '2:abc' | base64 -w0)/" "$block")
  [ "$status" -ne 0 ]
  [[ "$output" == *"app_encryption_keys del blocco"* ]]
  run ./scripts/keys.sh import --replace < <(sed "s/^backup_age_recipient .*/backup_age_recipient age1pq1$(printf 'q%.0s' $(seq 80))/" "$block")
  [ "$status" -ne 0 ]
  [[ "$output" == *"-pq=false"* ]]
  run ./scripts/keys.sh import --replace < <(sed 's/^fine$/postgres_password YWJj\nfine/' "$block")
  [ "$status" -ne 0 ]
  [[ "$output" == *"riga sconosciuta"* ]]
  [ "$(cat secrets/app_encryption_key)" = "$before" ]
  run ls -d secrets/replaced-*
  [ "$status" -ne 0 ]
}

@test "import never writes through a link, and export names a missing file" {
  ./scripts/keys.sh export >"$block" 2>/dev/null
  ln -sf "$work/../elsewhere-$$" secrets/better_auth_secrets.link
  rm secrets/better_auth_secrets && mv secrets/better_auth_secrets.link secrets/better_auth_secrets
  run ./scripts/keys.sh import --replace <"$block"
  [ "$status" -ne 0 ]
  [[ "$output" == *"è un collegamento"* ]]
  [ ! -e "$work/../elsewhere-$$" ]
  rm secrets/better_auth_secrets
  run ./scripts/keys.sh export
  [ "$status" -ne 0 ]
  [[ "$output" == *"manca secrets/better_auth_secrets"* ]]
}
