#!/usr/bin/env bash
# The keys that open the sealed data of the database (tokens of Meta, App Secrets, mail
# passwords, 2FA): the copies of the database are useless without them (review 11, point 1).
# From the installation's folder, as root:
#   ./scripts/keys.sh export                    prints the block to keep in the password manager
#   ./scripts/keys.sh import [--replace]        puts a saved block back in secrets/ (from stdin)
# The block also carries the public key of the backups (BACKUP_AGE_RECIPIENT), which import
# writes in .env when it is missing. export never writes a file; import never overwrites a
# different key without --replace, and then keeps the keys it replaces in secrets/replaced-*/.
set -euo pipefail
umask 077

cd "$(dirname "${BASH_SOURCE[0]}")/.."
# shellcheck source=scripts/lib/common.sh
source scripts/lib/common.sh

KEY_FILES=(app_encryption_key app_encryption_keys better_auth_secret better_auth_secrets)
HEADER="feedway-keys-v1"
RECIPIENT_PATTERN='^age1[0-9a-z]{58}$'
FOOTER="fine"

usage() {
  die "uso: ./scripts/keys.sh export | ./scripts/keys.sh import [--replace] < blocco.txt"
}

is_key() {
  [ "$(printf '%s' "$1" | base64 -d 2>/dev/null | wc -c)" -eq 32 ]
}

# fingerprint FILE...: 12 hex characters of the files' sha256, to tell two blocks apart
fingerprint() {
  cat "$@" | sha256sum | cut -c1-12
}

# versions_ok NAME STRICT: the file of the versions in $incoming has only comments, or
# `version:value` entries separated by commas; STRICT=1 wants every value a 32 byte key.
versions_ok() {
  local entry entries
  entries="$({ grep -v '^[[:space:]]*#' "$incoming/$1" || true; } | tr -d ' \t\r\n' | tr ',' '\n' | sed '/^$/d')"
  while IFS= read -r entry; do
    [ -n "$entry" ] || continue
    [[ "$entry" =~ ^[1-9][0-9]*:.+$ ]] || return 1
    [ "$2" = 0 ] || is_key "${entry#*:}" || return 1
  done <<<"$entries"
}

export_keys() {
  local name recipient
  for name in "${KEY_FILES[@]}"; do
    [ -e "secrets/$name" ] || die "manca secrets/$name: aggiorna prima Feedway alla 0.17.0 o successiva (./scripts/update.sh)."
    [ -r "secrets/$name" ] || die "non riesco a leggere secrets/$name: lancia lo script da root (sudo -i)."
  done
  log "Copia tutto il blocco qui sotto, dalla riga «$HEADER» a «$FOOTER», in una nota sicura del" >&2
  log "gestore di password, accanto alla chiave privata dei backup. Non incollarlo in chat o in email." >&2
  log "" >&2
  printf '# Chiavi di Feedway, %s, %s (impronta %s)\n' \
    "$(env_get PANEL_URL)" "$(date +%Y-%m-%d)" "$(cd secrets && fingerprint "${KEY_FILES[@]}")"
  printf '%s\n' "$HEADER"
  for name in "${KEY_FILES[@]}"; do
    printf '%s %s\n' "$name" "$(base64 -w0 <"secrets/$name")"
  done
  # public: on a new server the copies of tomorrow open with the same private key
  recipient="$(env_get BACKUP_AGE_RECIPIENT)"
  [ -z "$recipient" ] || printf 'backup_age_recipient %s\n' "$recipient"
  printf '%s\n' "$FOOTER"
}

import_keys() {
  local current made_env=0 replace="$1" line name value started=0 finished=0 stamp moved="" differ="" recipient=""
  if [ ! -d secrets ]; then
    mkdir secrets
    # with sudo on a new server: install.sh, run later by the same person, writes in it too
    [ -z "${SUDO_UID:-}" ] || chown "$SUDO_UID:${SUDO_GID:-$SUDO_UID}" secrets
  fi
  chmod 700 secrets
  # inside secrets/, never in /tmp; global: the trap runs after the function has returned
  incoming="$(mktemp -d secrets/.incoming.XXXXXX)"
  # the keys never stay in a temporary folder
  trap 'rm -rf "$incoming"' EXIT
  [ ! -t 0 ] || log "Incolla il blocco salvato (da «$HEADER» a «$FOOTER») e premi Invio:" >&2
  while IFS= read -r line || [ -n "$line" ]; do
    line="$(trim "$line")"
    case "$line" in
      "" | "#"*) continue ;;
      "$HEADER")
        started=1
        continue
        ;;
      "$FOOTER")
        finished=1
        break
        ;;
    esac
    [ "$started" = 1 ] || continue
    name="${line%% *}"
    value="${line#* }"
    if [ "$name" = backup_age_recipient ]; then
      case "$value" in
        age1pq1*) die "la chiave pubblica dei backup del blocco è post-quantum (age1pq1…), che l'age della VPS non conosce: creane una classica con «age-keygen -pq=false». Non ho cambiato nulla." ;;
      esac
      [[ "$value" =~ $RECIPIENT_PATTERN ]] ||
        die "la chiave pubblica dei backup del blocco non è valida (age1…). Non ho cambiato nulla."
      recipient="$value"
      continue
    fi
    case " ${KEY_FILES[*]} " in
      *" $name "*) ;;
      *) die "riga sconosciuta nel blocco: «$name». Non ho cambiato nulla." ;;
    esac
    printf '%s' "$value" | base64 -d >"$incoming/$name" 2>/dev/null ||
      die "il valore di $name non si legge (blocco copiato a metà?). Non ho cambiato nulla."
  done
  if [ "$started" != 1 ] || [ "$finished" != 1 ]; then
    die "manca la riga «$HEADER» o «$FOOTER»: incolla tutto il blocco. Non ho cambiato nulla."
  fi
  for name in "${KEY_FILES[@]}"; do
    [ -f "$incoming/$name" ] || die "nel blocco manca $name. Non ho cambiato nulla."
  done
  is_key "$(cat "$incoming/app_encryption_key")" ||
    die "app_encryption_key del blocco non è una chiave di 32 byte. Non ho cambiato nulla."
  [ -s "$incoming/better_auth_secret" ] ||
    die "better_auth_secret del blocco è vuoto. Non ho cambiato nulla."
  versions_ok app_encryption_keys 1 ||
    die "app_encryption_keys del blocco non è nella forma «2:chiave,1:chiave». Non ho cambiato nulla."
  versions_ok better_auth_secrets 0 ||
    die "better_auth_secrets del blocco non è nella forma «2:segreto,1:segreto». Non ho cambiato nulla."
  for name in "${KEY_FILES[@]}"; do
    # root writes through: never into what a link points to
    [ ! -L "secrets/$name" ] || die "secrets/$name è un collegamento: toglilo e rilancia. Non ho cambiato nulla."
  done

  for name in "${KEY_FILES[@]}"; do
    [ -e "secrets/$name" ] || continue
    [ -r "secrets/$name" ] || die "non riesco a leggere secrets/$name: lancia lo script da root (sudo -i)."
    cmp -s "secrets/$name" "$incoming/$name" || differ="$differ $name"
  done
  if [ -n "$differ" ] && [ "$replace" != 1 ]; then
    die "in secrets/ ci sono già chiavi diverse da quelle del blocco:$differ. Se è una VPS nuova, o le chiavi giuste sono quelle del blocco, rilancia con --replace. Non ho cambiato nulla."
  fi
  if [ -n "$differ" ]; then
    stamp="$(date +%Y%m%d-%H%M%S)"
    moved="secrets/replaced-$stamp"
    mkdir -p "$moved"
    for name in $differ; do cp -p "secrets/$name" "$moved/$name"; done
  fi
  for name in "${KEY_FILES[@]}"; do
    if [ -e "secrets/$name" ]; then
      # in place: the file keeps its owner and permissions (and docker's bind mount)
      cat "$incoming/$name" >"secrets/$name"
    else
      cp "$incoming/$name" "secrets/$name"
      chmod 600 "secrets/$name"
      if [ "${INSTALL_SKIP_CHOWN:-0}" != "1" ] && ! as_root chown 10001:10001 "secrets/$name" 2>/dev/null; then
        warn "non riesco a dare secrets/$name all'utente 10001 dell'app: lancia 'sudo chown 10001:10001 secrets/$name'."
      fi
    fi
  done
  if [ -n "$recipient" ]; then
    current="$(env_get BACKUP_AGE_RECIPIENT)"
    if [ -z "$current" ]; then
      [ -f "$ENV_FILE" ] || made_env=1
      env_set BACKUP_AGE_RECIPIENT "$recipient"
      if [ "${made_env:-0}" = 1 ] && [ -n "${SUDO_UID:-}" ]; then
        chown "$SUDO_UID:${SUDO_GID:-$SUDO_UID}" "$ENV_FILE"
      fi
      log "Chiave pubblica dei backup scritta in .env: install.sh non ne crea una nuova."
    elif [ "$current" != "$recipient" ]; then
      warn "in .env BACKUP_AGE_RECIPIENT è diversa da quella del blocco: le copie di domani si aprirebbero con un'altra chiave privata. Se quella giusta è del blocco, scrivi in .env BACKUP_AGE_RECIPIENT=$recipient e lancia ./scripts/compose.sh up -d backup."
    fi
  fi
  log "Chiavi rimesse in secrets/ (impronta $(cd secrets && fingerprint "${KEY_FILES[@]}"))."
  [ -z "$moved" ] || log "Le chiavi di prima sono in $moved: toglile quando Feedway è ripartito bene."
  log "Su una VPS nuova ora lancia ./scripts/install.sh, poi ./scripts/restore.sh (runbook backup-e-ripristino)."
}

[ "$#" -ge 1 ] || usage
case "$1" in
  export)
    [ "$#" -eq 1 ] || usage
    export_keys
    ;;
  import)
    case "$#:${2:-}" in
      1:) import_keys 0 ;;
      2:--replace) import_keys 1 ;;
      *) usage ;;
    esac
    ;;
  -h | --help)
    sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'
    ;;
  *) usage ;;
esac
