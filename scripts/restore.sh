#!/usr/bin/env bash
# Puts Feedway back as it was in a copy (plan 11 Task 2, runbook backup-e-ripristino).
#   ./scripts/restore.sh [--from <cartella>] [feedway-AAAA-MM-GG-HHMM.dump.age] < chiave.txt
# --from: a folder with the copies (daily/, weekly/, monthly/, library/), for example the one
# downloaded from Google Drive; without it, the backup folder of this server (BACKUP_DIR).
# The private key of age arrives on standard input, never in a file of this server or in the
# arguments. Replaces the database and puts the library's files back: it asks to type RIPRISTINA
# first. Stops web, worker, mcp and backup, restores, starts everything and checks /api/ready.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
# shellcheck source=scripts/lib/common.sh
source scripts/lib/common.sh
# shellcheck source=scripts/lib/backup.sh
source scripts/lib/backup.sh

CONFIRM_WORD="RIPRISTINA"

from=""
name=""
while [ $# -gt 0 ]; do
  case "$1" in
    --from)
      [ $# -ge 2 ] || die "--from vuole una cartella."
      from="$2"
      shift
      ;;
    -h | --help)
      sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    -*) die "Opzione sconosciuta: $1" ;;
    *)
      [ -z "$name" ] || die "Una copia alla volta."
      name="$1"
      ;;
  esac
  shift
done

require_docker
[ -f "$ENV_FILE" ] || die "Manca .env: prima installa Feedway (scripts/install.sh), poi ripristina."
folder="${from:-$(backup_dir_of)}"
[ -d "$folder" ] || die "La cartella $folder non c'è."
folder="$(cd "$folder" && pwd)"
dump="$(pick_dump "$folder" "$name")"
has_library=0
if [ -f "$folder/library/index.json" ]; then
  has_library=1
else
  warn "in $folder non c'è la copia della libreria (library/index.json): ripristino solo il database."
fi
read_identity

# the key must open the copy before anything is touched: the whole file is decrypted and
# counted (age checks every piece of it)
log "Controllo che la chiave apra $dump…"
bytes="$(age_in_image "$folder" "/restore/$dump" 2>/dev/null | wc -c)" || bytes=0
[ "$bytes" -gt 0 ] || die "La chiave non apre $dump, o il file è rovinato. Non ho cambiato nulla."
if [ "$has_library" = 1 ]; then
  # a library copied with an older key would stop the restore half way, the app stopped
  read -r key size <<<"$(library_sample "$folder" 1)" || key=""
  if [ -z "$key" ] || [ "$key" = invalid ]; then
    die "La copia della libreria in $folder non si legge (index.json). Non ho cambiato nulla."
  fi
  got="$(age_in_image "$folder" "/restore/library/$key.age" 2>/dev/null | wc -c)" || got=-1
  [ "$got" -eq "$size" ] || die "La chiave non apre la copia della libreria in $folder/library (copiata con un'altra chiave?). Non ho cambiato nulla: vedi «Chiave persa» nel runbook."
fi
copy_at="$(copy_instant "${dump##*/}")" || die "Non riesco a leggere la data di ${dump##*/}."

# the copies made from now on should open with the same key
recipient="$(printf '%s\n' "$identity" |
  dc run --rm --no-deps -T --entrypoint age-keygen backup -y 2>/dev/null)" || recipient=""
if [ -n "$recipient" ] && [ "$recipient" != "$(env_get BACKUP_AGE_RECIPIENT)" ]; then
  warn "le copie di questo server usano un'altra chiave. Perché si aprano con questa, metti in .env"
  warn "  BACKUP_AGE_RECIPIENT=$recipient"
  warn "e riavvia il backup: ./scripts/compose.sh up -d backup"
fi

log ""
log "Stai per sostituire il database di Feedway con la copia ${dump##*/}"
[ "$has_library" = 0 ] || log "e rimettere i file della libreria dalla copia in $folder/library."
log "Ciò che è stato fatto dopo quella copia va perso."
# only the tests answer for the person (bats, compose-smoke.sh)
confirm="${FEEDWAY_TEST_RESTORE_CONFIRM:-}"
if [ -z "$confirm" ]; then
  { [ -r /dev/tty ] && printf 'Scrivi %s per continuare: ' "$CONFIRM_WORD" >/dev/tty; } ||
    die "Serve la conferma scritta: lancia lo script da un terminale."
  IFS= read -r confirm </dev/tty || confirm=""
fi
[ "$confirm" = "$CONFIRM_WORD" ] || die "Conferma non data: non ho cambiato nulla."

log "Fermo web, worker, mcp e backup…"
dc stop web worker mcp backup
dc up -d --wait postgres

log "Ripristino il database…"
psql_app -d postgres -c "drop database if exists app with (force)" -c "create database app owner app_migrator"
errors="$(mktemp)"
if ! age_in_image "$folder" "/restore/$dump" 2>"$errors" |
  dc exec -T postgres pg_restore --exit-on-error -U postgres -d app 2>>"$errors"; then
  tail -n 5 "$errors" >&2
  rm -f "$errors"
  die "Ripristino del database non riuscito. Riprova dopo aver controllato l'errore: i servizi restano fermi."
fi
rm -f "$errors"
# what the first start of postgres gives the new database (docker/postgres/roles.sql)
psql_app -d app >/dev/null <<'SQL'
ALTER SCHEMA public OWNER TO app_migrator;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO app_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE app_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE app_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO app_runtime;
SQL

if [ "$has_library" = 1 ]; then
  log "Rimetto i file della libreria (può volerci un po')…"
  printf '%s\n' "$identity" |
    dc run --rm --no-deps -T -v "$folder/library:/restore-library:ro" worker \
      cli restore-library /restore-library --copy-at "$copy_at" ||
    die "Alcuni file della libreria non sono tornati (vedi sopra). Rilancia lo script: rimette solo quelli che mancano."
fi

log "Riavvio Feedway…"
dc up -d --wait || die "Feedway non riparte: guarda ./scripts/compose.sh logs --tail 50 migrate web worker"
dc exec -T web node -e \
  "fetch('http://127.0.0.1:3000/api/ready').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))" ||
  die "Feedway è partito ma /api/ready non risponde: guarda ./scripts/compose.sh logs --tail 50 web"
log "Ripristino completato dalla copia ${dump##*/}. Entra nel pannello e controlla gli ultimi post."
