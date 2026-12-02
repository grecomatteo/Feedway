#!/usr/bin/env bash
# Changes app_encryption_key or better_auth_secret without losing data (D-35), from /opt/feedway
# as root:
#   ./scripts/rotate-secret.sh app_encryption_key
#   ./scripts/rotate-secret.sh better_auth_secret
# The new key is born here and lands only in secrets/: never on a command line or in a variable
# that outlives the script. Safe to run again after an interruption: a version already added and
# not yet in use is finished, never generated a second time.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
# shellcheck source=scripts/lib/common.sh
source scripts/lib/common.sh

usage() {
  die "uso: ./scripts/rotate-secret.sh app_encryption_key | better_auth_secret"
}

[ "$#" -eq 1 ] || usage
name="$1"
case "$name" in
  app_encryption_key) services=(web worker mcp) ;;
  better_auth_secret) services=(web) ;;
  *) usage ;;
esac
single="secrets/$name"
list="secrets/${name}s"

[ -r "$single" ] || die "non riesco a leggere $single: lancia lo script da root (sudo -i)."
[ -f "$list" ] || die "$list manca: aggiorna prima a Feedway 0.17.0 o successiva (./scripts/update.sh)."
[ -w "$list" ] || die "non riesco a scrivere $list: lancia lo script da root (sudo -i)."

is_key() {
  [ "$(printf '%s' "$1" | base64 -d 2>/dev/null | wc -c)" -eq 32 ]
}

# The versions in the file, one `version:key` per line, newest first. Comment and blank lines
# are what the app ignores too.
read_versions() {
  { grep -v '^[[:space:]]*#' "$list" || true; } | tr -d ' \t\r\n' | tr ',' '\n' | sed '/^$/d' | sort -t: -k1,1nr
}

current="$(tr -d '\n' <"$single")"
is_key "$current" || die "$single non contiene una chiave di 32 byte in base64: non cambio nulla."
versions="$(read_versions)"
if [ -z "$versions" ]; then
  versions="1:$current"
fi
while IFS= read -r entry; do
  if ! [[ "$entry" =~ ^[1-9][0-9]*:.+$ ]] || ! is_key "${entry#*:}"; then
    die "$list non è nella forma «2:chiave,1:chiave»: correggilo a mano prima di andare avanti."
  fi
done <<<"$versions"
[ -z "$(cut -d: -f1 <<<"$versions" | uniq -d)" ] || die "$list ripete una versione: correggilo a mano."
[ "$name" = better_auth_secret ] || grep -qxF -- "$current" <(cut -d: -f2- <<<"$versions") ||
  die "la chiave di $single non è tra quelle di $list: correggi a mano prima di andare avanti."

newest="$(head -n 1 <<<"$versions")"
newest_version="${newest%%:*}"

restart() {
  log "Riavvio ${services[*]} con le versioni nuove..."
  dc up -d --force-recreate --wait "${services[@]}"
}

# 1. A version newer than every other, written before anything else: if the script stops here,
# the next run finds it and goes on with it. Better Auth signs with the newest version and keeps
# better_auth_secret for the 2FA written before versions existed, so each run adds one.
if [ "$name" = better_auth_secret ] || [ "${newest#*:}" = "$current" ]; then
  newest_version=$((newest_version + 1))
  key="$(openssl rand -base64 32 | tr -d '\n')"
  is_key "$key" || die "openssl non ha prodotto una chiave valida: non cambio nulla."
  printf '%s\n' "$(printf '%s:%s\n%s\n' "$newest_version" "$key" "$versions" | paste -sd ',')" >"$list"
  unset key
  log "Versione $newest_version aggiunta in $list (le versioni di prima restano per leggere)."
else
  log "La versione $newest_version è già in $list: riprendo da lì."
fi
restart

if [ "$name" = better_auth_secret ]; then
  # the old versions stay: Better Auth reads with them the 2FA written before (D-148 E)
  log "Fatto. Da ora i cookie si firmano con la versione $newest_version: tutti rifanno l'accesso."
  log "Salva le chiavi nuove nel gestore di password, al posto del blocco di prima: ./scripts/keys.sh export"
  exit 0
fi

# 2. Everything sealed with an older version is sealed again with the new one. The command
# stops with an error if a value no key opens: then the old versions must stay.
log "Ricifro le chiavi delle agenzie e i segreti della piattaforma..."
./scripts/fw.sh rotate-encryption-key </dev/null ||
  die "la ricifratura non è finita: le versioni vecchie restano in $list. Leggi l'esito qui sopra e rilancia questo script."

# 3. Only the new version stays.
newest="$(head -n 1 <<<"$(read_versions)")"
printf '%s' "${newest#*:}" >"$single"
printf '%s\n' "$newest" >"$list"
log "Versione $newest_version in uso, le versioni vecchie tolte da $list."
restart
log "Fatto. Salva le chiavi nuove nel gestore di password: ./scripts/keys.sh export"
log "Tieni anche il blocco di prima per 3 mesi: le copie del database fatte prima di oggi si aprono"
log "solo con quello (docs/runbooks/backup-e-ripristino.md, «Le chiavi»)."
