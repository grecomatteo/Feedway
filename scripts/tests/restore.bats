#!/usr/bin/env bats
# restore-check.sh and restore.sh (plan 11 Task 2) with the docker stub: the order of the steps,
# the key only on stdin, nothing touched before the key and the written confirmation.

load helpers

# a made-up key, built here so that no secret scanner mistakes it for a real one
KEY="AGE-SECRET-KEY-1$(printf 'Q%.0s' $(seq 58))"
ORG="0193a1b2-0000-7000-8000-000000000001"

setup() {
  setup_workdir
  backups="$INSTALL_BACKUP_DIR"
  mkdir -p "$backups/daily" "$backups/weekly" "$backups/monthly" "$backups/library/org/$ORG/media/m"
  touch "$backups/daily/feedway-2026-11-29-0310.dump.age" "$backups/daily/feedway-2026-11-30-0310.dump.age"
  touch "$backups/weekly/feedway-2026-11-22-0310.dump.age"
  # the stub's age decrypts every file to STUB_AGE_BODY: 10 bytes
  export STUB_AGE_BODY="0123456789"
  printf '[\n{"key":"org/%s/media/m/original.jpg","size":10,"modifiedAt":"2026-11-30T00:00:00.000Z","goneAt":null,"contentType":"image/jpeg"}\n]\n' \
    "$ORG" >"$backups/library/index.json"
  touch "$backups/library/org/$ORG/media/m/original.jpg.age"
  printf 'IMAGE=ghcr.io/example/app\nIMAGE_TAG=v0.1.0\nBACKUP_DIR=%s\nBACKUP_AGE_RECIPIENT=age1stub\n' "$backups" >.env
  keyfile="$work/../key-$$.txt"
  printf '# created: 2026-11-01\n# public key: age1stub\n%s\n' "$KEY" >"$keyfile"
}

teardown() {
  rm -f "$keyfile"
  teardown_workdir
}

line_of() { grep -n -- "$1" "$STUB_LOG" | head -1 | cut -d: -f1; }

@test "restore-check restores the newest copy in a temporary database and records ok" {
  run ./scripts/restore-check.sh <"$keyfile"
  [ "$status" -eq 0 ]
  [[ "$output" == *"Prova riuscita: 2 agenzie, 3 persone"* ]]
  grep -q -- '--entrypoint age backup --decrypt --identity - /restore/daily/feedway-2026-11-30-0310.dump.age' "$STUB_LOG"
  grep -q -- 'pg_restore --exit-on-error -U postgres -d app_restore_check_key' "$STUB_LOG"
  grep -q -- '-v status=ok -v dump=feedway-2026-11-30-0310.dump.age' "$STUB_LOG"
  # the temporary database goes at the end
  [ "$(grep -c 'drop database if exists app_restore_check_key' "$STUB_LOG")" -ge 2 ]
  # the key never in the arguments of a command
  run grep -q 'AGE-SECRET-KEY' "$STUB_LOG"
  [ "$status" -ne 0 ]
}

@test "restore-check takes a named copy from weekly and refuses a name that is not a copy" {
  run ./scripts/restore-check.sh feedway-2026-11-22-0310.dump.age <"$keyfile"
  [ "$status" -eq 0 ]
  grep -q -- '/restore/weekly/feedway-2026-11-22-0310.dump.age' "$STUB_LOG"
  run ./scripts/restore-check.sh '../../etc/passwd' <"$keyfile"
  [ "$status" -ne 0 ]
  [[ "$output" == *"non è il nome di una copia"* ]]
}

@test "restore-check without a key touches nothing" {
  run ./scripts/restore-check.sh <<<"non una chiave"
  [ "$status" -ne 0 ]
  [[ "$output" == *"Non è una chiave privata di age"* ]]
  run grep -q 'compose.* run \|create database' "$STUB_LOG"
  [ "$status" -ne 0 ]
}

@test "restore-check names a post-quantum key of age 1.4 instead of taking it" {
  run ./scripts/restore-check.sh <<<"AGE-SECRET-KEY-PQ-1$(printf 'Q%.0s' $(seq 80))"
  [ "$status" -ne 0 ]
  [[ "$output" == *"post-quantum"* ]]
  [[ "$output" == *"-pq=false"* ]]
}

@test "restore-check with the wrong key records the failure" {
  STUB_AGE_KEY="AGE-SECRET-KEY-1ALTRA" run ./scripts/restore-check.sh <"$keyfile"
  [ "$status" -ne 0 ]
  [[ "$output" == *"la chiave non apre questa copia"* ]]
  grep -q -- '-v status=failed' "$STUB_LOG"
}

@test "restore-check fails when row level security does not come back" {
  STUB_RESTORED_FACTS="2 3 10 12 5 0 0" run ./scripts/restore-check.sh <"$keyfile"
  [ "$status" -ne 0 ]
  [[ "$output" == *"politiche RLS: 0 invece di 40"* ]]
  grep -q -- '-v status=failed' "$STUB_LOG"
}

@test "restore-check of a copy made before an update that added RLS rules passes with a note" {
  # the copy has 2 policies and 1 forced table fewer than the database updated since
  STUB_RESTORED_FACTS="2 3 10 12 5 38 29" run ./scripts/restore-check.sh <"$keyfile"
  [ "$status" -eq 0 ]
  [[ "$output" == *"copia di prima di un aggiornamento"* ]]
  grep -q -- '-v status=ok' "$STUB_LOG"
}

@test "restore-check fails when the copy has more RLS rules than the database" {
  STUB_RESTORED_FACTS="2 3 10 12 5 41 30" run ./scripts/restore-check.sh <"$keyfile"
  [ "$status" -ne 0 ]
  [[ "$output" == *"politiche RLS: 41 invece di 40"* ]]
}

@test "restore-check checks the keys of secrets/ on the copy" {
  run ./scripts/restore-check.sh <"$keyfile"
  [ "$status" -eq 0 ]
  [[ "$output" == *"Le chiavi di secrets/ aprono"* ]]
  grep -q -- 'worker cli check-encryption-keys --database app_restore_check_key' "$STUB_LOG"
  STUB_KEYS=differ run ./scripts/restore-check.sh <"$keyfile"
  [ "$status" -ne 0 ]
  [[ "$output" == *"le chiavi di secrets/ non aprono"* ]]
  grep -q -- '-v status=failed' "$STUB_LOG"
}

@test "restore-check --library decrypts files of the copy and checks their size" {
  run ./scripts/restore-check.sh --library <"$keyfile"
  [ "$status" -eq 0 ]
  grep -q -- "/restore/library/org/$ORG/media/m/original.jpg.age" "$STUB_LOG"
  STUB_AGE_BODY="corto" run ./scripts/restore-check.sh --library <"$keyfile"
  [ "$status" -ne 0 ]
  [[ "$output" == *"byte invece di 10"* ]]
}

@test "restore asks the written confirmation and changes nothing without it" {
  FEEDWAY_TEST_RESTORE_CONFIRM=si run ./scripts/restore.sh <"$keyfile"
  [ "$status" -ne 0 ]
  [[ "$output" == *"Conferma non data"* ]]
  # asked before the copy is even opened: an unsigned copy is not run without a yes
  run grep -q 'stop web\|create database\|pg_restore\|rename' "$STUB_LOG"
  [ "$status" -ne 0 ]
}

@test "restore with the wrong key stops before anything" {
  STUB_AGE_KEY="AGE-SECRET-KEY-1ALTRA" FEEDWAY_TEST_RESTORE_CONFIRM=RIPRISTINA run ./scripts/restore.sh <"$keyfile"
  [ "$status" -ne 0 ]
  [[ "$output" == *"Non ho cambiato nulla"* ]]
  run grep -q 'stop web' "$STUB_LOG"
  [ "$status" -ne 0 ]
}

@test "restore checks the copy aside, then stops the app, puts it in place, restores the library and checks ready" {
  FEEDWAY_TEST_RESTORE_CONFIRM=RIPRISTINA run ./scripts/restore.sh <"$keyfile"
  [ "$status" -eq 0 ]
  [[ "$output" == *"Ripristino completato dalla copia feedway-2026-11-30-0310.dump.age"* ]]
  restore="$(line_of 'pg_restore --exit-on-error -U postgres -d app_restore_incoming')"
  grant="$(line_of 'GRANT USAGE ON SCHEMA public TO app_runtime')"
  keys="$(line_of 'worker cli check-encryption-keys --database app_restore_incoming')"
  stop="$(line_of 'stop web worker mcp backup')"
  aside="$(line_of 'alter database app rename to app_restore_previous')"
  swap="$(line_of 'alter database app_restore_incoming rename to app')"
  library="$(line_of 'worker cli restore-library /restore-library')"
  up="$(grep -n 'up -d --wait$' "$STUB_LOG" | head -1 | cut -d: -f1)"
  ready="$(line_of 'api/ready')"
  dropped="$(grep -n 'drop database if exists app_restore_previous' "$STUB_LOG" | tail -1 | cut -d: -f1)"
  [ "$restore" -lt "$grant" ] && [ "$grant" -lt "$keys" ] && [ "$keys" -lt "$stop" ]
  [ "$stop" -lt "$aside" ] && [ "$aside" -lt "$swap" ] && [ "$swap" -lt "$library" ]
  [ "$library" -lt "$up" ] && [ "$up" -lt "$ready" ] && [ "$ready" -lt "$dropped" ]
  # the database in use is never dropped, only put aside
  run grep -q 'drop database if exists app with' "$STUB_LOG"
  [ "$status" -ne 0 ]
  grep -q -- "$(cd "$backups" && pwd)/library:/restore-library:ro" "$STUB_LOG"
  # the posts due between the copy and now are counted on the copy
  grep -q "p.scheduled_at > :'copy_at'::timestamptz" "$STUB_LOG"
  # the files deleted before the copy (03:10 in Rome, 02:10 UTC) stay out
  grep -q -- 'restore-library /restore-library --copy-at 2026-11-30T02:10:00Z' "$STUB_LOG"
  run grep -q 'AGE-SECRET-KEY' "$STUB_LOG"
  [ "$status" -ne 0 ]
}

@test "restore with keys in secrets/ that do not open the copy stops before anything" {
  STUB_KEYS=differ FEEDWAY_TEST_RESTORE_CONFIRM=RIPRISTINA run ./scripts/restore.sh <"$keyfile"
  [ "$status" -ne 0 ]
  [[ "$output" == *"keys.sh import --replace"* ]]
  [[ "$output" == *"Non ho cambiato il database in uso"* ]]
  run grep -q 'stop web\|rename to app' "$STUB_LOG"
  [ "$status" -ne 0 ]
}

@test "restore stops when the key check does not run" {
  STUB_KEYS=broken FEEDWAY_TEST_RESTORE_CONFIRM=RIPRISTINA run ./scripts/restore.sh <"$keyfile"
  [ "$status" -ne 0 ]
  [[ "$output" == *"Il controllo delle chiavi non è partito"* ]]
  run grep -q 'stop web\|rename to app' "$STUB_LOG"
  [ "$status" -ne 0 ]
}

@test "restore of a copy the cli cannot check warns and goes on" {
  STUB_KEYS=old FEEDWAY_TEST_RESTORE_CONFIRM=RIPRISTINA run ./scripts/restore.sh <"$keyfile"
  [ "$status" -eq 0 ]
  [[ "$output" == *"non sono riuscito a controllare le chiavi"* ]]
  grep -q 'rename to app' "$STUB_LOG"
}

@test "restore from a downloaded folder without the library restores the database only" {
  from="$work/../drive-$$"
  mkdir -p "$from/monthly"
  touch "$from/monthly/feedway-2026-10-01-0310.dump.age"
  FEEDWAY_TEST_RESTORE_CONFIRM=RIPRISTINA run ./scripts/restore.sh --from "$from" <"$keyfile"
  rm -rf "$from"
  [ "$status" -eq 0 ]
  [[ "$output" == *"ripristino solo il database"* ]]
  grep -q -- '/restore/monthly/feedway-2026-10-01-0310.dump.age' "$STUB_LOG"
  run grep -q 'restore-library' "$STUB_LOG"
  [ "$status" -ne 0 ]
}

@test "a copy that does not restore stops before anything, and a new key is pointed out" {
  STUB_PG_RESTORE_FAILS=1 FEEDWAY_TEST_RESTORE_CONFIRM=RIPRISTINA run ./scripts/restore.sh <"$keyfile"
  [ "$status" -ne 0 ]
  [[ "$output" == *"non si ripristina"* ]]
  [[ "$output" == *"Non ho cambiato il database in uso"* ]]
  run grep -q 'stop web\|rename to app' "$STUB_LOG"
  [ "$status" -ne 0 ]
  STUB_AGE_RECIPIENT=age1altra FEEDWAY_TEST_RESTORE_CONFIRM=no run ./scripts/restore.sh <"$keyfile"
  [[ "$output" == *"BACKUP_AGE_RECIPIENT=age1altra"* ]]
}

@test "restore with a library copied with another key stops before anything" {
  STUB_AGE_LIBRARY_FAILS=1 FEEDWAY_TEST_RESTORE_CONFIRM=RIPRISTINA run ./scripts/restore.sh <"$keyfile"
  [ "$status" -ne 0 ]
  [[ "$output" == *"non apre la copia della libreria"* ]]
  run grep -q 'stop web\|create database\|rename to app' "$STUB_LOG"
  [ "$status" -ne 0 ]
}
