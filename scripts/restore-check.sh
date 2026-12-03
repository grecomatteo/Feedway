#!/usr/bin/env bash
# The monthly restore check with the private key (plan 11 Task 2, runbook backup-e-ripristino).
#   ./scripts/restore-check.sh [--library] [feedway-AAAA-MM-GG-HHMM.dump.age] < chiave.txt
# The key arrives on standard input (pasted at the prompt, or from the file), never in a file
# of this server or in the arguments. Takes the newest copy (or the one named), decrypts it in a
# stream into a temporary database inside the postgres container, checks it as the nightly test
# does, writes the result in restore_checks (Piattaforma → Stato) and drops the database.
# It also checks that the keys of secrets/ open the copy's sealed values (tokens, passwords).
# --library also decrypts 5 files of the library's copy at random and checks their size.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
# shellcheck source=scripts/lib/common.sh
source scripts/lib/common.sh
# shellcheck source=scripts/lib/backup.sh
source scripts/lib/backup.sh

CHECK_DB="app_restore_check_key"
CHECKED_TABLES="organizations users posts post_targets media"

library=0
name=""
while [ $# -gt 0 ]; do
  case "$1" in
    --library) library=1 ;;
    -h | --help)
      sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'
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
[ -f "$ENV_FILE" ] || die "Manca .env: lancia lo script dalla cartella dell'installazione."
folder="$(backup_dir_of)"
[ -d "$folder" ] || die "La cartella delle copie $folder non c'è."
dump="$(pick_dump "$folder" "$name")"
read_identity

log "Prova del ripristino di $dump"

drop_check_db() {
  psql_app -d app -c "drop database if exists $CHECK_DB with (force)" >/dev/null 2>&1 || true
}
trap drop_check_db EXIT

# record STATUS TEXT: one row in restore_checks, as postgres (the app's role cannot write it)
record() {
  psql_app -d app -v "status=$1" -v "dump=${dump##*/}" -v "text=$2" \
    -v "tables=$3" >/dev/null <<'SQL'
insert into restore_checks (id, checked_at, status, dump_name, tables_checked, error_text)
values (gen_random_uuid(), now(), :'status', :'dump', :'tables'::int, nullif(left(:'text', 500), ''));
SQL
}

fail() {
  record failed "$1" 0 || warn "esito non registrato in restore_checks"
  die "Prova non riuscita: $1"
}

drop_check_db
psql_app -d app -c "create database $CHECK_DB" >/dev/null

errors="$(mktemp)"
if ! age_in_image "$folder" "/restore/$dump" 2>"$errors" |
  dc exec -T postgres pg_restore --exit-on-error -U postgres -d "$CHECK_DB" 2>>"$errors"; then
  reason="$(grep -v '^$' "$errors" | tail -n 3 | tr '\n' ' ')"
  rm -f "$errors"
  case "$reason" in
    *"no identity matched"* | *"incorrect"*) fail "la chiave non apre questa copia" ;;
    *) fail "decifratura o ripristino non riusciti: ${reason:-errore sconosciuto}" ;;
  esac
fi
rm -f "$errors"

# the same checks as the nightly test: the tables are there and readable, row level security is
# forced, never more than in the database running now; the rows are counted (the live ones
# have moved on)
facts() {
  local counts="" t
  for t in $CHECKED_TABLES; do counts="$counts(select count(*) from $t)::text || ' ' || "; done
  psql_app -d "$1" -c "select $counts
    (select count(*) from pg_policies where schemaname = 'public')::text || ' ' ||
    (select count(*) from pg_class k join pg_namespace n on n.oid = k.relnamespace
      where n.nspname = 'public' and k.relkind in ('r', 'p') and k.relforcerowsecurity)::text"
}
restored="$(facts "$CHECK_DB" 2>/dev/null)" || fail "la copia ripristinata non si legge"
live="$(facts app)" || die "Il database in uso non risponde."
read -r organizations users posts post_targets media policies forced <<<"$restored"
read -r _ _ _ _ _ live_policies live_forced <<<"$live"
problems=()
[ "$organizations" -gt 0 ] || problems+=("nessuna agenzia")
[ "$users" -gt 0 ] || problems+=("nessuna persona")
# fewer rules than now is a copy made before an update that added some (the nightly test already
# compared the copy with its own snapshot): a note, not a failed test (revisione finale, punto 7)
if [ "$policies" -eq 0 ] || [ "$policies" -gt "$live_policies" ]; then
  problems+=("politiche RLS: $policies invece di $live_policies")
fi
if [ "$forced" -eq 0 ] || [ "$forced" -gt "$live_forced" ]; then
  problems+=("tabelle con RLS forzata: $forced invece di $live_forced")
fi
if [ "$policies" -lt "$live_policies" ] || [ "$forced" -lt "$live_forced" ]; then
  warn "la copia ha meno regole RLS del database in uso ($policies politiche invece di $live_policies, $forced tabelle forzate invece di $live_forced): è una copia di prima di un aggiornamento. Dopo il backup della notte la prova torna pari."
fi

# the keys of secrets/ open the tokens and passwords of the copy: the copy alone is not enough
# to start again (review 11, point 1)
keys=0
if grant_schema "$CHECK_DB"; then
  check_keys_on "$CHECK_DB" || keys=$?
else
  keys=70
fi
case "$keys" in
  0) ;;
  3) problems+=("le chiavi di secrets/ non aprono i token e le password della copia") ;;
  70) warn "chiavi di secrets/ non controllate su questa copia (una copia di una versione precedente?)." ;;
  *) problems+=("il controllo delle chiavi di secrets/ non è partito (codice $keys): vedi i messaggi qui sopra") ;;
esac

if [ "$library" = 1 ]; then
  index="$folder/library/index.json"
  if [ ! -f "$index" ]; then
    problems+=("la copia della libreria non c'è ($index)")
  else
    picked="$(library_sample "$folder" 5)" || picked=""
    [ -n "$picked" ] || problems+=("la copia della libreria è vuota")
    while read -r key size; do
      [ -n "$key" ] || continue
      if [ "$key" = invalid ]; then
        problems+=("chiave della libreria non valida")
        continue
      fi
      got="$(age_in_image "$folder" "/restore/library/$key.age" 2>/dev/null | wc -c)" || got=-1
      [ "$got" -eq "$size" ] || problems+=("file della libreria $key: $got byte invece di $size")
    done <<<"$picked"
  fi
fi

if [ "${#problems[@]}" -gt 0 ]; then
  text="$(printf '%s; ' "${problems[@]}")"
  fail "${text%; }"
fi

tables="$(wc -w <<<"$CHECKED_TABLES" | tr -d ' ')"
record ok "" "$tables"
log "Prova riuscita: $organizations agenzie, $users persone, $posts post, $post_targets destinazioni, $media file; RLS forzata su $forced tabelle."
[ "$keys" != 0 ] || log "Le chiavi di secrets/ aprono i token e le password della copia."
[ "$library" = 0 ] || log "Libreria: 5 file a caso decifrati, dimensioni giuste."
log "Esito registrato: lo vedi in Piattaforma → Stato."
