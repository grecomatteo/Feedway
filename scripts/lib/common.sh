#!/usr/bin/env bash
# Shared helpers for install.sh and update.sh. Meant to be sourced, from the repository root.
# shellcheck shell=bash

log() { printf '%s\n' "$*"; }
warn() { printf 'Attenzione: %s\n' "$*" >&2; }
die() {
  printf 'Errore: %s\n' "$*" >&2
  exit 1
}

ENV_FILE=".env"

# env_get KEY: prints the value from .env, or nothing.
env_get() {
  [ -f "$ENV_FILE" ] || return 0
  sed -n "s/^$1=//p" "$ENV_FILE" | tail -n 1
}

# env_set KEY VALUE: replaces the line or appends it. Values never contain newlines.
env_set() {
  local key="$1" value="$2" tmp
  tmp="$(mktemp)"
  if [ -f "$ENV_FILE" ]; then
    grep -v "^${key}=" "$ENV_FILE" >"$tmp" || true
  fi
  printf '%s=%s\n' "$key" "$value" >>"$tmp"
  cat "$tmp" >"$ENV_FILE"
  rm -f "$tmp"
}

# env_default KEY VALUE: sets the key only when it is missing.
env_default() {
  [ -n "$(env_get "$1")" ] || env_set "$1" "$2"
}

# dc ARGS...: docker compose for this repository. COMPOSE_FILE from .env wins over the default;
# COMPOSE_PROFILES (the public host's `public`) comes from .env too.
dc() {
  local files profiles
  files="${COMPOSE_FILE:-$(env_get COMPOSE_FILE)}"
  profiles="${COMPOSE_PROFILES:-$(env_get COMPOSE_PROFILES)}"
  COMPOSE_FILE="${files:-docker/compose.yml}" COMPOSE_PROFILES="$profiles" \
    docker compose --project-directory . "$@"
}

# tailscale_dns_name SERVICE: the node's name in the tailnet, with the final dot; empty after 2 min.
tailscale_dns_name() {
  local name=""
  for _ in $(seq 1 60); do
    name="$(dc exec -T "$1" tailscale status --json --peers=false 2>/dev/null |
      sed -n 's/.*"DNSName": *"\([^"]*\)".*/\1/p' | head -n 1)" || name=""
    [ -z "$name" ] || break
    sleep 2
  done
  printf '%s' "$name"
}

require_docker() {
  command -v docker >/dev/null 2>&1 || die "Docker non è installato."
  local major
  major="$(docker --version | sed -n 's/^Docker version \([0-9]*\)\..*/\1/p')"
  { [ -n "$major" ] && [ "$major" -ge 24 ]; } || die "Serve Docker 24 o successivo."
  local compose
  compose="$(docker compose version --short 2>/dev/null | sed 's/^v//')" || compose=""
  case "$compose" in
    2.* | [3-9]*) ;;
    *) die "Serve Docker Compose v2 (il comando 'docker compose')." ;;
  esac
  docker info >/dev/null 2>&1 || die "Docker non risponde: avvia il servizio o aggiungi l'utente al gruppo docker."
}

# trim TEXT: without leading and trailing spaces, as the configuration reads it.
trim() {
  local text="$1"
  text="${text#"${text%%[![:space:]]*}"}"
  printf '%s' "${text%"${text##*[![:space:]]}"}"
}

# check_organization_name NAME: what the configuration accepts (2 to 80 characters), without what
# .env would read as a variable, a comment or a quoted value. The panel can rename it later.
check_organization_name() {
  # characters, not bytes, whatever the server's locale
  local LC_ALL=C.UTF-8
  case "$1" in
    *'$'* | *'#'* | *\\* | *'`'* | \'* | \"*)
      die "Il nome dell'agenzia non può contenere \$ # \\ o \` né iniziare con le virgolette: potrai cambiarlo dal pannello."
      ;;
  esac
  if [ "${#1}" -lt 2 ] || [ "${#1}" -gt 80 ]; then
    die "Il nome dell'agenzia deve avere da 2 a 80 caratteri."
  fi
}

BOOTSTRAP_LINK_COMMAND="docker compose run --rm --no-deps worker cli bootstrap-link"

# print_bootstrap_link: while no platform administrator exists, prints the link that creates the
# first account (valid one hour). Never fails: the stack is already running at this point.
print_bootstrap_link() {
  local link errors status=0
  errors="$(mktemp)"
  link="$(dc run --rm --no-deps -T worker cli bootstrap-link 2>"$errors")" || status=$?
  case "$status" in
    0)
      log ""
      log "Per creare il tuo account apri questo link entro un'ora:"
      log "  $link"
      log "Se scade, chiedine uno nuovo con: $BOOTSTRAP_LINK_COMMAND"
      ;;
    # 1 with this message: the account exists already, nothing to do
    1) grep -q "già creato" "$errors" || warn "link per il primo account non creato: $(cat "$errors")" ;;
    # 64: a release without the command (before tappa 2)
    64) ;;
    *) warn "link per il primo account non creato: $(cat "$errors"). Riprova con: $BOOTSTRAP_LINK_COMMAND" ;;
  esac
  rm -f "$errors"
  return 0
}

# as_root COMMAND...: the command as root, with sudo when needed (never asking a password).
as_root() {
  if [ "$(id -u)" -eq 0 ]; then "$@"; else sudo -n "$@"; fi
}

BACKUP_DIR_DEFAULT="/srv/backups/feedway"

# prepare_backup_dir: the folder of the nightly copies (plan 11, BACKUP_DIR in .env), written by
# the backup's container (user 10001) and read by the owner's rclone. Created when missing,
# never emptied. It is given to 10001 only when this script made it, or it is empty, or it is
# already 10001's: an existing folder of the owner's keeps its owner and permissions.
# INSTALL_SKIP_CHOWN=1 (tests) leaves the owner as it is.
prepare_backup_dir() {
  local dir created=0 owner first
  dir="$(env_get BACKUP_DIR)"
  dir="${dir:-$BACKUP_DIR_DEFAULT}"
  case "$dir" in
    /*) ;;
    *) die "BACKUP_DIR in .env deve essere un percorso assoluto (ora è '$dir')." ;;
  esac
  dir="${dir%/}"
  case "$dir" in
    "" | /srv | /home | /root | /etc | /var | /usr | /opt | /tmp | /mnt | /media | /var/lib | "${HOME%/}")
      die "BACKUP_DIR non può essere '${dir:-/}': scegli una cartella solo per le copie, per esempio $BACKUP_DIR_DEFAULT."
      ;;
  esac
  [ ! -L "$dir" ] || die "BACKUP_DIR ($dir) è un collegamento: scrivi in .env il percorso della cartella vera."
  env_set BACKUP_DIR "$dir"
  if [ ! -d "$dir" ]; then
    mkdir -p "$dir" 2>/dev/null || as_root mkdir -p "$dir" 2>/dev/null ||
      { warn "non riesco a creare $dir: crealo con 'sudo install -d -o 10001 -g 10001 -m 755 $dir'."; return 0; }
    created=1
  fi
  [ "${INSTALL_SKIP_CHOWN:-0}" != "1" ] || return 0
  owner="$(stat -c %u "$dir" 2>/dev/null)" || owner=""
  first="$(find "$dir" -mindepth 1 -maxdepth 1 -print -quit 2>/dev/null ||
    as_root find "$dir" -mindepth 1 -maxdepth 1 -print -quit 2>/dev/null)" || first="?"
  if [ "$created" = 1 ] || [ "$owner" = 10001 ] || [ -z "$first" ]; then
    if ! { as_root chown 10001:10001 "$dir" && as_root chmod 755 "$dir"; } 2>/dev/null; then
      warn "non riesco a dare $dir all'utente 10001 del backup: lancia 'sudo chown 10001:10001 $dir'."
    fi
  else
    warn "$dir non è vuota e non è dell'utente 10001 del backup: non la cambio. Se è la cartella giusta,"
    warn "  lancia 'sudo chown 10001:10001 $dir', oppure scegli in .env una cartella vuota."
  fi
}

# ensure_rotation_secrets: secrets/app_encryption_keys and secrets/better_auth_secrets (D-35),
# the versions of a key while it changes. Docker wants the files: when missing they are written
# with a comment only, which the app reads as "not set". Never overwritten.
ROTATION_PLACEHOLDER='# Vuoto: vale il file senza la «s». Per cambiare la chiave: docs/runbooks/rotazione-segreti.md'
ensure_rotation_secrets() {
  local name file
  for name in app_encryption_keys better_auth_secrets; do
    file="secrets/$name"
    [ ! -e "$file" ] || continue
    (umask 077 && printf '%s\n' "$ROTATION_PLACEHOLDER" >"$file")
    if [ "${INSTALL_SKIP_CHOWN:-0}" != "1" ] && ! as_root chown 10001:10001 "$file" 2>/dev/null; then
      warn "non riesco a dare $file all'utente 10001 dell'app: lancia 'sudo chown 10001:10001 $file'."
    fi
  done
}

# ensure_backup_secret: secrets/database_backup_url, the backup's connection as `postgres`
# (plan 11), made from secrets/postgres_password when missing and given to the backup's user
# (10001). The password stays in this shell: printf is a builtin, never in a command line.
ensure_backup_secret() {
  local file="secrets/database_backup_url" password
  [ ! -s "$file" ] || return 0
  password="$(cat secrets/postgres_password 2>/dev/null || as_root cat secrets/postgres_password 2>/dev/null)" ||
    password=""
  [ -n "$password" ] || die "Non riesco a leggere secrets/postgres_password per creare $file: rilancia con sudo."
  (umask 077 && printf 'postgres://postgres:%s@postgres:5432/app' "$password" >"$file")
  if [ "${INSTALL_SKIP_CHOWN:-0}" != "1" ] && ! as_root chown 10001:10001 "$file" 2>/dev/null; then
    warn "non riesco a dare $file all'utente 10001 del backup: lancia 'sudo chown 10001:10001 $file'."
  fi
}

# The Cloudflare tunnel of the domain (ADR 029). Its credentials file is a placeholder while
# there is no domain: Docker wants the file, update.sh wants it not empty.
TUNNEL_PLACEHOLDER="non-usata"
ensure_tunnel_secret() {
  local file="secrets/cloudflared_credentials"
  [ ! -e "$file" ] || return 0
  (umask 077 && printf '%s' "$TUNNEL_PLACEHOLDER" >"$file")
}

# host_of URL: the host of an https address, or nothing.
host_of() {
  local rest="${1#https://}"
  [ "$rest" != "$1" ] || return 0
  rest="${rest%%/*}"
  printf '%s' "${rest%%:*}"
}

# render_tunnel_config: docker/cloudflared/config.json with this installation's names and tunnel,
# in .state/cloudflared/config.yml, the file cloudflared reads. The rules stay those of the
# release; only the names change. Readable by cloudflared's user (nothing secret in it).
render_tunnel_config() {
  local panel public id out=".state/cloudflared/config.yml" tmp
  panel="$(host_of "$(env_get PANEL_URL)")"
  public="$(host_of "$(env_get PUBLIC_URL)")"
  id="$(env_get CLOUDFLARED_TUNNEL_ID)"
  [[ "$panel" =~ ^[a-z0-9.-]+$ ]] || die "PANEL_URL in .env non è un indirizzo https del dominio."
  [[ "$public" =~ ^[a-z0-9.-]+$ ]] || die "PUBLIC_URL in .env non è un indirizzo https del dominio."
  [[ "$id" =~ ^[0-9a-f-]{36}$ ]] || die "CLOUDFLARED_TUNNEL_ID in .env non è l'id di un tunnel: rilancia install.sh."
  mkdir -p .state/cloudflared
  tmp="$(mktemp .state/cloudflared/config.XXXXXX)"
  sed -e "s/@PANEL_HOST@/$panel/g" -e "s/@PUBLIC_HOST@/$public/g" -e "s/@TUNNEL_ID@/$id/g" \
    docker/cloudflared/config.json >"$tmp"
  chmod 644 "$tmp"
  mv -f "$tmp" "$out"
}

# check_tunnel_config: cloudflared reads the rules as it will at start; a mistake stops here.
check_tunnel_config() {
  dc run --rm --no-deps cloudflared tunnel --config /etc/cloudflared/config.yml ingress validate >/dev/null ||
    die "cloudflared non accetta le regole in .state/cloudflared/config.yml: lancia 'docker compose run --rm --no-deps cloudflared tunnel --config /etc/cloudflared/config.yml ingress validate' per vedere l'errore."
}
