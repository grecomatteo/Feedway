#!/usr/bin/env bats

load helpers

key() { openssl rand -base64 32 | tr -d '\n'; }

setup() {
  setup_workdir
  printf 'IMAGE=ghcr.io/example/app\nIMAGE_TAG=v0.1.0\n' >.env
  mkdir -p secrets
  old="$(key)"
  printf '%s' "$old" >secrets/app_encryption_key
  printf '# Vuoto\n' >secrets/app_encryption_keys
  auth="$(key)"
  printf '%s' "$auth" >secrets/better_auth_secret
  printf '# Vuoto\n' >secrets/better_auth_secrets
}

teardown() {
  teardown_workdir
}

@test "rotate-secret.sh app_encryption_key: new version, reseal with both, then only the new one" {
  run ./scripts/rotate-secret.sh app_encryption_key
  [ "$status" -eq 0 ]
  new="$(cat secrets/app_encryption_key)"
  [ "$new" != "$old" ]
  [ "$(cat secrets/app_encryption_keys)" = "2:$new" ]
  # the reseal ran while both versions were listed, after the services restarted with them
  grep -q "^keys at reseal: 2:$new,1:$old$" "$STUB_LOG"
  [ "$(grep -c 'up -d --force-recreate --wait web worker mcp' "$STUB_LOG")" -eq 2 ]
  # never on a command line
  ! grep -q -- "$new" <(grep '^docker ' "$STUB_LOG")
}

@test "rotate-secret.sh app_encryption_key: a failed reseal keeps the old version, a rerun finishes" {
  STUB_RESEAL_FAILS=1 run ./scripts/rotate-secret.sh app_encryption_key
  [ "$status" -ne 0 ]
  [ "$(cat secrets/app_encryption_key)" = "$old" ]
  listed="$(cat secrets/app_encryption_keys)"
  [[ "$listed" == 2:*",1:$old" ]]
  # the rerun keeps the version 2 already written, never a second one
  run ./scripts/rotate-secret.sh app_encryption_key
  [ "$status" -eq 0 ]
  [ "2:$(cat secrets/app_encryption_key)" = "${listed%%,*}" ]
  [ "$(cat secrets/app_encryption_keys)" = "${listed%%,*}" ]
}

@test "rotate-secret.sh app_encryption_key: a second change adds version 3" {
  ./scripts/rotate-secret.sh app_encryption_key >/dev/null
  second="$(cat secrets/app_encryption_key)"
  ./scripts/rotate-secret.sh app_encryption_key >/dev/null
  grep -q "^keys at reseal: 3:[^,]*,2:$second$" "$STUB_LOG"
  [[ "$(cat secrets/app_encryption_keys)" == 3:* ]]
}

@test "rotate-secret.sh refuses a list that does not hold the key in use" {
  printf '2:%s,1:%s\n' "$(key)" "$(key)" >secrets/app_encryption_keys
  before="$(cat secrets/app_encryption_keys)"
  run ./scripts/rotate-secret.sh app_encryption_key
  [ "$status" -ne 0 ]
  [[ "$output" == *"non è tra quelle"* ]]
  [ "$(cat secrets/app_encryption_keys)" = "$before" ]
  ! grep -q 'up -d' "$STUB_LOG"
}

@test "rotate-secret.sh refuses a malformed list" {
  printf '2:corta,1:%s\n' "$old" >secrets/app_encryption_keys
  run ./scripts/rotate-secret.sh app_encryption_key
  [ "$status" -ne 0 ]
  [[ "$output" == *"non è nella forma"* ]]
}

@test "rotate-secret.sh better_auth_secret: adds a version each time and keeps the others" {
  ./scripts/rotate-secret.sh better_auth_secret >/dev/null
  [ "$(cat secrets/better_auth_secret)" = "$auth" ]
  [[ "$(cat secrets/better_auth_secrets)" =~ ^2:[^,]+,1:${auth//+/\\+}$ ]] || {
    cat secrets/better_auth_secrets
    false
  }
  ./scripts/rotate-secret.sh better_auth_secret >/dev/null
  [[ "$(cat secrets/better_auth_secrets)" == 3:*,2:*",1:$auth" ]]
  grep -q 'up -d --force-recreate --wait web$' "$STUB_LOG"
  ! grep -q 'rotate-encryption-key' "$STUB_LOG"
}

@test "rotate-secret.sh without the list file asks to update first" {
  rm secrets/app_encryption_keys
  run ./scripts/rotate-secret.sh app_encryption_key
  [ "$status" -ne 0 ]
  [[ "$output" == *"update.sh"* ]]
}
