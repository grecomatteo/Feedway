#!/usr/bin/env bash
# Puts Feedway back as it was in a copy (plan 11 Task 2, runbook backup-e-ripristino).
#   ./scripts/restore.sh [--from <cartella>] [feedway-AAAA-MM-GG-HHMM.dump.age] < chiave.txt
# --from: a folder with the copies (daily/, weekly/, monthly/, library/), for example the one
# downloaded from Google Drive; without it, the backup folder of this server (BACKUP_DIR).
# The private key of age arrives on standard input, never in a file of this server or in the
# arguments. It asks to type RIPRISTINA, restores the copy next to the database in use and checks
# it there (the keys of secrets/, the posts due since the copy) before the database in use is
# touched; then stops web, worker, mcp and backup, puts the copy in place of the database (the
# one of before is dropped once Feedway is ready), the library's files back, starts everything
# and checks /api/ready.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
# shellcheck source=scripts/lib/common.sh
source scripts/lib/common.sh
# shellcheck source=scripts/lib/backup.sh
source scripts/lib/backup.sh

CONFIRM_WORD="RIPRISTINA"
INCOMING_DB="app_restore_incoming"
PREVIOUS_DB="app_restore_previous"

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
      sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'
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

dc up -d --wait postgres >/dev/null
# the copy is restored next to the database in use and checked there; only then it takes the
# place of `app`, with two renames (the database of before stays until Feedway is ready again)
drop_incoming() {
  psql_app -d postgres -c "drop database if exists $INCOMING_DB with (force)" >/dev/null 2>&1 || true
}
trap drop_incoming EXIT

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

# ask_confirm: the word typed at the terminal (only the tests answer for the person)
ask_confirm() {
  local confirm="${FEEDWAY_TEST_RESTORE_CONFIRM:-}"
  if [ -z "$confirm" ]; then
    { [ -r /dev/tty ] && printf 'Scrivi %s per continuare: ' "$CONFIRM_WORD" >/dev/tty; } ||
      die "Serve la conferma scritta: lancia lo script da un terminale."
    IFS= read -r confirm </dev/tty || confirm=""
  fi
  [ "$confirm" = "$CONFIRM_WORD" ] || die "Conferma non data: non ho cambiato nulla."
}

log ""
log "Stai per sostituire il database di Feedway con la copia ${dump##*/}"
[ "$has_library" = 0 ] || log "e rimettere i file della libreria dalla copia in $folder/library."
log "Ciò che è stato fatto dopo quella copia va perso. Prima apro la copia in un database a"
log "parte e controllo le chiavi: se qualcosa non va mi fermo senza toccare quello in uso."
# asked before the copy is opened: a copy is not signed (D-148 F), and opening it runs it
ask_confirm

log "Apro la copia $dump accanto al database in uso…"
drop_incoming
psql_app -d postgres -c "create database $INCOMING_DB owner app_migrator" >/dev/null
errors="$(mktemp)"
if ! age_in_image "$folder" "/restore/$dump" 2>"$errors" |
  dc exec -T postgres pg_restore --exit-on-error -U postgres -d "$INCOMING_DB" 2>>"$errors"; then
  if grep -q 'no identity matched\|incorrect' "$errors"; then
    rm -f "$errors"
    die "La chiave non apre $dump. Non ho cambiato il database in uso."
  fi
  tail -n 5 "$errors" >&2
  rm -f "$errors"
  die "La copia $dump non si ripristina (file rovinato o spazio finito?). Non ho cambiato il database in uso."
fi
rm -f "$errors"
grant_schema "$INCOMING_DB"

# the tokens, App Secrets and mail passwords of the copy are sealed with the keys of secrets/:
# a new server with keys of its own would restore a Feedway that does not start (review 11, 1)
log "Controllo che le chiavi di secrets/ aprano i dati della copia…"
keys=0
check_keys_on "$INCOMING_DB" || keys=$?
case "$keys" in
  0) ;;
  3)
    log ""
    log "Le chiavi di questo server non aprono i token di Meta e le password della copia."
    log "Succede su una VPS nuova, o con una copia fatta prima di un cambio della chiave."
    log "Rimetti le chiavi che hai salvato (./scripts/keys.sh import --replace), poi rilancia:"
    log "docs/runbooks/backup-e-ripristino.md, «Ripristino su una VPS nuova»."
    die "Chiavi diverse da quelle della copia. Non ho cambiato il database in uso."
    ;;
  70) warn "non sono riuscito a controllare le chiavi sulla copia (una copia di una versione precedente?): se Feedway non riparte, guarda «Le chiavi dei dati» nel runbook." ;;
  *) die "Il controllo delle chiavi non è partito (codice $keys, vedi sopra): controlla secrets/app_encryption_key e app_encryption_keys. Non ho cambiato il database in uso." ;;
esac

# what the worker finds at its start: due before now and never published (review 11, point 2)
late="$(psql_app -d "$INCOMING_DB" -v "copy_at=$copy_at" <<'SQL'
select count(*) from post_targets t join posts p on p.id = t.post_id
where t.status in ('scheduled', 'preparing', 'ready', 'publishing', 'retrying', 'unknown')
  and p.scheduled_at > :'copy_at'::timestamptz and p.scheduled_at <= now();
SQL
)" || late=""
if [ "${late:-0}" -gt 0 ] 2>/dev/null; then
  log ""
  log "Attenzione: $late pubblicazioni erano programmate tra la copia e adesso. Nella copia non"
  log "risultano uscite: Feedway le segnerà «non pubblicato» (con un avviso alle agenzie), e"
  log "quelle degli ultimi 15 minuti le pubblicherà di nuovo. Controlla i profili e non premere"
  log "«Riprova» su quelle già uscite: runbook, «Dopo il ripristino»."
  ask_confirm
fi

log "Fermo web, worker, mcp e backup…"
dc stop web worker mcp backup

log "Metto la copia al posto del database…"
psql_app -d postgres -c "drop database if exists $PREVIOUS_DB with (force)" >/dev/null
psql_app -d postgres >/dev/null <<SQL || die "Non riesco a mettere da parte il database in uso: i servizi restano fermi, il database è com'era. Rilancia lo script."
select pg_terminate_backend(pid) from pg_stat_activity where datname = 'app' and pid <> pg_backend_pid();
alter database app rename to $PREVIOUS_DB;
SQL
if ! psql_app -d postgres -c "alter database $INCOMING_DB rename to app" >/dev/null; then
  psql_app -d postgres -c "alter database $PREVIOUS_DB rename to app" >/dev/null ||
    die "Il database di prima è in $PREVIOUS_DB e la copia in $INCOMING_DB: rinomina a mano $PREVIOUS_DB in app (runbook, «Problemi»)."
  die "Non riesco a mettere la copia al posto del database: ho rimesso quello di prima, i servizi restano fermi. Rilancia lo script."
fi
trap - EXIT

if [ "$has_library" = 1 ]; then
  log "Rimetto i file della libreria (può volerci un po')…"
  printf '%s\n' "$identity" |
    dc run --rm --no-deps -T -v "$folder/library:/restore-library:ro" worker \
      cli restore-library /restore-library --copy-at "$copy_at" ||
    die "Alcuni file della libreria non sono tornati (vedi sopra). Rilancia lo script: rimette solo quelli che mancano."
fi

log "Riavvio Feedway…"
dc up -d --wait || die "Feedway non riparte: guarda ./scripts/compose.sh logs --tail 50 migrate web worker (il database di prima è in $PREVIOUS_DB)."
dc exec -T web node -e \
  "fetch('http://127.0.0.1:3000/api/ready').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))" ||
  die "Feedway è partito ma /api/ready non risponde: guarda ./scripts/compose.sh logs --tail 50 web (il database di prima è in $PREVIOUS_DB)."
psql_app -d postgres -c "drop database if exists $PREVIOUS_DB with (force)" >/dev/null ||
  warn "non sono riuscito a togliere $PREVIOUS_DB, il database di prima: toglilo quando hai controllato."
log "Ripristino completato dalla copia ${dump##*/}. Entra nel pannello e controlla gli ultimi post."
