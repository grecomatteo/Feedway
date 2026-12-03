#!/usr/bin/env bash
# Shared helpers for restore-check.sh and restore.sh (plan 11 Task 2). Sourced after common.sh,
# from the repository root. The private key of age is read once from standard input and lives
# only in a shell variable: it reaches `age` through a pipe, never a file or an argument.
# shellcheck shell=bash

RESTORE_DUMP_PATTERN='^feedway-[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9]{4}\.dump\.age$'

# read_identity: the private key from stdin into $identity, then stdin is closed. From a
# terminal it asks without echo; from a pipe it takes the key line of an age-keygen file.
read_identity() {
  local line=""
  identity=""
  if [ -t 0 ]; then
    printf 'Incolla la chiave privata di age (AGE-SECRET-KEY-1…) e premi Invio: ' >&2
    IFS= read -rs line || true
    printf '\n' >&2
    identity="$(trim "$line")"
  else
    while IFS= read -r line || [ -n "$line" ]; do
      line="$(trim "$line")"
      case "$line" in
        AGE-SECRET-KEY-1* | AGE-SECRET-KEY-PQ-1*)
          identity="$line"
          break
          ;;
      esac
    done
  fi
  case "$identity" in
    # age 1.4 makes post-quantum keys by default: the age of the VPS does not know them
    AGE-SECRET-KEY-PQ-1*)
      die "È una chiave post-quantum di age 1.4 (AGE-SECRET-KEY-PQ-1…), che l'age della VPS non conosce. Le copie si aprono con la chiave classica: creala con «age-keygen -pq=false» (runbook backup, «Chiave persa»)."
      ;;
  esac
  [[ "$identity" =~ ^AGE-SECRET-KEY-1[0-9A-Z]{58}$ ]] ||
    die "Non è una chiave privata di age (AGE-SECRET-KEY-1…). Passala sullo standard input."
  # nothing after this reads what is left of the key's file (docker forwards stdin)
  exec </dev/null
}

# backup_dir_of: the folder of the copies on this server (BACKUP_DIR in .env, or the default).
backup_dir_of() {
  local dir
  dir="$(env_get BACKUP_DIR)"
  printf '%s' "${dir:-$BACKUP_DIR_DEFAULT}"
}

# pick_dump FOLDER [NAME]: prints the dump's path relative to FOLDER (daily/…, weekly/…,
# monthly/…). Without NAME the newest one; a NAME must look like the backup's own names.
pick_dump() {
  local folder="$1" name="${2:-}" sub
  if [ -n "$name" ]; then
    [[ "$name" =~ $RESTORE_DUMP_PATTERN ]] ||
      die "'$name' non è il nome di una copia (feedway-AAAA-MM-GG-HHMM.dump.age)."
    for sub in daily weekly monthly; do
      if [ -f "$folder/$sub/$name" ]; then
        printf '%s/%s' "$sub" "$name"
        return 0
      fi
    done
    die "La copia '$name' non c'è in $folder (daily, weekly, monthly)."
  fi
  # the names sort by date; a daily copy is never older than the weekly and monthly ones
  for sub in daily weekly monthly; do
    [ -d "$folder/$sub" ] || continue
    name="$(find "$folder/$sub" -maxdepth 1 -type f -name 'feedway-*.dump.age' -printf '%f\n' |
      grep -E "$RESTORE_DUMP_PATTERN" | sort | tail -n 1)" || name=""
    if [ -n "$name" ]; then
      printf '%s/%s' "$sub" "$name"
      return 0
    fi
  done
  die "Nessuna copia in $folder (daily, weekly, monthly)."
}

# age_in_image FOLDER ARGS...: age of the image, with FOLDER mounted read only at /restore and
# the key on its standard input (`--identity -`).
age_in_image() {
  local folder="$1"
  shift
  printf '%s\n' "$identity" |
    dc run --rm --no-deps -T -v "$folder:/restore:ro" --entrypoint age backup \
      --decrypt --identity - "$@"
}

# library_sample FOLDER N: N entries of FOLDER/library/index.json at random, one "KEY SIZE" a
# line; a key that is not one of the library's own (the folder may come from Drive) stops here.
library_sample() {
  local index="$1/library/index.json" entry key size
  grep -o '"key":"[^"]*","size":[0-9]*' "$index" | shuf -n "$2" | while IFS= read -r entry; do
    key="$(printf '%s' "$entry" | sed 's/^"key":"\([^"]*\)".*/\1/')"
    size="${entry##*:}"
    if ! [[ "$key" =~ ^(org|users)/[0-9a-f-]{36}/[^[:space:]]+$ ]] || [[ "$key" == *..* ]]; then
      printf 'invalid 0\n'
      continue
    fi
    printf '%s %s\n' "$key" "$size"
  done
}

# copy_instant NAME: the instant of a copy's name (its minute in TZ_DEFAULT), ISO in UTC.
copy_instant() {
  local stamp tz
  stamp="$(printf '%s' "$1" | sed -E 's/^feedway-([0-9]{4}-[0-9]{2}-[0-9]{2})-([0-9]{2})([0-9]{2}).*/\1 \2:\3/')"
  tz="$(env_get TZ_DEFAULT)"
  TZ=UTC date -d "TZ=\"${tz:-Europe/Rome}\" $stamp" +%Y-%m-%dT%H:%M:00Z
}

# grant_schema DB: what the first start of postgres gives the app's database
# (docker/postgres/roles.sql), on a database restored from a copy: pg_dump does not carry it.
grant_schema() {
  psql_app -d "$1" >/dev/null <<'SQL'
ALTER SCHEMA public OWNER TO app_migrator;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO app_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE app_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE app_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO app_runtime;
SQL
}

# check_keys_on DB: the keys of secrets/ (app_encryption_key, app_encryption_keys) against the
# sealed values of DB, a copy restored next to `app`. 0: they open everything; 3: they do not
# (another server's keys, or a copy from before a rotation); 70: not checked, the query failed
# (a copy of an older version); anything else: the check did not run (configuration, image).
check_keys_on() {
  local code=0
  dc run --rm --no-deps -T worker cli check-encryption-keys --database "$1" </dev/null >/dev/null || code=$?
  return "$code"
}

# psql_app ARGS...: psql as postgres in the postgres container, stopping at the first error.
psql_app() {
  dc exec -T postgres psql -U postgres -v ON_ERROR_STOP=1 -X -q -At "$@"
}
