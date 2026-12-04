#!/usr/bin/env bash
# Installs Feedway on a fresh host: secrets, configuration, Tailscale and the stack.
# Safe to run again: existing secrets and keys are never rewritten.
#
# Non-interactive mode (CI): INSTALL_NONINTERACTIVE=1 with INSTALL_TS_HOSTNAME,
# INSTALL_TS_AUTHKEY_FILE, INSTALL_OWNER_EMAIL and INSTALL_AGE_KEY_OUT (INSTALL_ORGANIZATION_NAME
# is optional). Also
# INSTALL_SKIP_TAILSCALE=1, INSTALL_IMAGE, INSTALL_IMAGE_TAG and INSTALL_SKIP_CHOWN=1 (tests only).
# INSTALL_BACKUP_DIR: the folder of the nightly copies (default /srv/backups/feedway, plan 11).
# The public host of the media (spec §16.1): INSTALL_PUBLIC=1 with INSTALL_TS_PUBLIC_AUTHKEY_FILE
# (INSTALL_TS_PUBLIC_HOSTNAME is optional), INSTALL_PUBLIC=0 to turn it off; unset keeps it as is.
# The domain (ADR 029): INSTALL_DOMAIN=<dominio> with INSTALL_TUNNEL_CREDENTIALS_FILE (the file of
# `cloudflared tunnel create`), INSTALL_ACCESS_TEAM and INSTALL_ACCESS_AUD; INSTALL_DOMAIN= (empty)
# turns it off; unset keeps it as is. It needs the public host, which keeps the files for Meta.
set -euo pipefail
umask 077

cd "$(dirname "${BASH_SOURCE[0]}")/.."
# shellcheck source=scripts/lib/common.sh
source scripts/lib/common.sh

noninteractive="${INSTALL_NONINTERACTIVE:-0}"
skip_tailscale="${INSTALL_SKIP_TAILSCALE:-0}"

# 1) prerequisites
require_docker
command -v openssl >/dev/null 2>&1 || die "Manca openssl."
command -v age-keygen >/dev/null 2>&1 || die "Manca age (pacchetto 'age'): serve per la chiave dei backup."
# the image runs a release, never `latest` (spec §16.1): found before anything is written
image_tag="${INSTALL_IMAGE_TAG:-$(env_get IMAGE_TAG)}"
if [ -z "$image_tag" ]; then
  image_tag="$(git describe --tags --exact-match --match 'v*' 2>/dev/null)" ||
    die "Non trovo la versione da installare. Scarica Feedway con 'git clone' e scegli una release con 'git checkout vX.Y.Z', poi rilancia."
fi
# INSTALL_IMAGE_TAG is the tests' own image (`ci`): everything else must be a release
[ -n "${INSTALL_IMAGE_TAG:-}" ] || [[ "$image_tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] ||
  die "La versione '$image_tag' non è una release (vX.Y.Z): correggi IMAGE_TAG in .env, poi rilancia."

# 2) answers
ask() { # ask VAR "question" default
  local var="$1" question="$2" default="$3" answer
  if [ "$noninteractive" = "1" ]; then
    printf -v "$var" '%s' "$default"
    return
  fi
  read -r -p "$question [$default]: " answer
  printf -v "$var" '%s' "${answer:-$default}"
}

ts_hostname=""
owner_email=""
organization_name=""
ts_hostname_default="${INSTALL_TS_HOSTNAME:-$(env_get TS_HOSTNAME)}"
owner_default="${INSTALL_OWNER_EMAIL:-$(env_get BOOTSTRAP_OWNER_EMAIL)}"
ask ts_hostname "Nome host Tailscale" "${ts_hostname_default:-pannello}"
ask owner_email "Email dell'Owner" "$owner_default"
[ -n "$owner_email" ] || die "L'email dell'Owner è obbligatoria."
organization_default="${INSTALL_ORGANIZATION_NAME:-$(env_get BOOTSTRAP_ORGANIZATION_NAME)}"
ask organization_name "Nome della tua agenzia" "${organization_default:-La mia agenzia}"
organization_name="$(trim "$organization_name")"
check_organization_name "$organization_name"

# The public host (spec §16.1): a second Tailscale node with Funnel, only for the files Meta
# downloads (/m/) and the client link (/share/). On as before unless the answer changes it.
public_host=0
case ",$(env_get COMPOSE_PROFILES)," in *,public,*) public_host=1 ;; esac
public_before="$public_host"
if [ "$noninteractive" = "1" ]; then
  case "${INSTALL_PUBLIC:-}" in
    1) public_host=1 ;;
    0) public_host=0 ;;
  esac
elif [ "$skip_tailscale" != "1" ]; then
  public_answer=""
  ask public_answer "Attivare l'host pubblico dei media con Tailscale Funnel? (s/n)" "$([ "$public_host" = "1" ] && echo s || echo n)"
  case "$public_answer" in
    s | S | si | sì | y | Y) public_host=1 ;;
    *) public_host=0 ;;
  esac
fi
ts_public_hostname=""
if [ "$public_host" = "1" ]; then
  [ "$skip_tailscale" != "1" ] || die "L'host pubblico non si attiva senza Tailscale."
  ts_public_default="${INSTALL_TS_PUBLIC_HOSTNAME:-$(env_get TS_PUBLIC_HOSTNAME)}"
  ask ts_public_hostname "Nome host Tailscale dell'host pubblico" "${ts_public_default:-feedway-media}"
  [ "$ts_public_hostname" != "$ts_hostname" ] ||
    die "Il nome dell'host pubblico deve essere diverso da quello del pannello."
fi

# The domain (ADR 029): the panel on app.<dominio> behind Cloudflare Access and the pages on
# pub.<dominio>, both through a Cloudflare tunnel; the files for Meta stay on Funnel.
domain="$(env_get FEEDWAY_DOMAIN)"
domain_before="$domain"
if [ "$noninteractive" = "1" ]; then
  [ -z "${INSTALL_DOMAIN+x}" ] || domain="$INSTALL_DOMAIN"
elif [ "$public_host" = "1" ]; then
  ask domain "Dominio di Feedway, per esempio esempio.it (scrivi - per nessuno)" "${domain:--}"
  [ "$domain" != "-" ] || domain=""
fi
domain="$(trim "$domain" | tr '[:upper:]' '[:lower:]')"
tunnel_credentials=""
tunnel_id=""
access_team=""
access_aud=""
if [ -n "$domain" ]; then
  [[ "$domain" =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$ ]] ||
    die "'$domain' non è un nome di dominio (per esempio esempio.it, senza https:// né www)."
  [ "$public_host" = "1" ] ||
    die "Il dominio ha bisogno dell'host pubblico con Tailscale Funnel: i file per Meta restano lì."
  if [ "$noninteractive" = "1" ]; then
    tunnel_credentials="${INSTALL_TUNNEL_CREDENTIALS_FILE:-}"
    access_team="${INSTALL_ACCESS_TEAM-$(env_get PANEL_ACCESS_TEAM)}"
    access_aud="${INSTALL_ACCESS_AUD-$(env_get PANEL_ACCESS_AUD)}"
  else
    ask tunnel_credentials "File delle credenziali del tunnel, scritto da 'cloudflared tunnel create' (vuoto: tieni quello di prima)" ""
    ask access_team "Nome del team di Cloudflare Access (quello prima di .cloudflareaccess.com)" "$(env_get PANEL_ACCESS_TEAM)"
    ask access_aud "Tag dell'applicazione di Cloudflare Access (AUD)" "$(env_get PANEL_ACCESS_AUD)"
  fi
  access_team="$(trim "$access_team" | tr '[:upper:]' '[:lower:]')"
  access_team="${access_team#https://}"
  access_team="${access_team%/}"
  access_team="${access_team%.cloudflareaccess.com}"
  access_aud="$(trim "$access_aud" | tr '[:upper:]' '[:lower:]')"
  [[ "$access_team" =~ ^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$ ]] ||
    die "Il nome del team di Cloudflare Access non è valido (Zero Trust → Impostazioni → Personalizzazione)."
  [[ "$access_aud" =~ ^[a-f0-9]{64}$ ]] ||
    die "Il tag dell'applicazione (AUD) non è valido: sono 64 caratteri, nella pagina dell'applicazione in Zero Trust → Accesso."
  if [ -n "$tunnel_credentials" ]; then
    [ -r "$tunnel_credentials" ] || die "Non riesco a leggere il file delle credenziali '$tunnel_credentials'."
    tunnel_id="$(sed -n 's/.*"TunnelID" *: *"\([0-9a-f-]\{36\}\)".*/\1/p' "$tunnel_credentials" | head -n 1)"
    if [ -z "$tunnel_id" ] || ! grep -q '"TunnelSecret"' "$tunnel_credentials"; then
      die "'$tunnel_credentials' non è il file delle credenziali di un tunnel (manca TunnelID o TunnelSecret)."
    fi
  elif [ -z "$(env_get CLOUDFLARED_TUNNEL_ID)" ]; then
    die "Manca il file delle credenziali del tunnel: crealo con la guida (docs/runbooks/dominio.md)."
  fi
fi

# 3) secrets
mkdir -p secrets
chmod 700 secrets

base64url() { openssl rand -base64 32 | tr '+/' '-_' | tr -d '=\n'; }

write_secret() { # write_secret name value: never overwrites
  local file="secrets/$1"
  if [ -e "$file" ]; then
    return
  fi
  printf '%s' "$2" >"$file"
  chmod 600 "$file"
}

write_secret postgres_password "$(base64url)"
write_secret db_migrator_password "$(base64url)"
write_secret db_runtime_password "$(base64url)"
write_secret app_encryption_key "$(openssl rand -base64 32 | tr -d '\n')"
write_secret better_auth_secret "$(openssl rand -base64 32 | tr -d '\n')"
write_secret database_url "postgres://app_runtime:$(cat secrets/db_runtime_password)@postgres:5432/app"
write_secret database_migrator_url "postgres://app_migrator:$(cat secrets/db_migrator_password)@postgres:5432/app"

if [ -e secrets/ts_authkey ]; then
  :
elif [ "$skip_tailscale" = "1" ]; then
  write_secret ts_authkey "non-usata"
elif [ "$noninteractive" = "1" ]; then
  [ -r "${INSTALL_TS_AUTHKEY_FILE:-}" ] || die "Indica INSTALL_TS_AUTHKEY_FILE."
  write_secret ts_authkey "$(tr -d '\n' <"$INSTALL_TS_AUTHKEY_FILE")"
else
  read -r -s -p "Chiave di autenticazione Tailscale (non viene mostrata): " authkey
  printf '\n'
  [ -n "$authkey" ] || die "La chiave Tailscale è obbligatoria."
  write_secret ts_authkey "$authkey"
fi

# the public node's key: a placeholder while the public host is off, replaced once it is on
if [ "$public_host" = "1" ] && [ "$(cat secrets/ts_public_authkey 2>/dev/null)" = "non-usata" ]; then
  rm -f secrets/ts_public_authkey
fi
if [ -e secrets/ts_public_authkey ]; then
  :
elif [ "$public_host" != "1" ]; then
  write_secret ts_public_authkey "non-usata"
elif [ "$noninteractive" = "1" ]; then
  [ -r "${INSTALL_TS_PUBLIC_AUTHKEY_FILE:-}" ] || die "Indica INSTALL_TS_PUBLIC_AUTHKEY_FILE."
  write_secret ts_public_authkey "$(tr -d '\n' <"$INSTALL_TS_PUBLIC_AUTHKEY_FILE")"
else
  read -r -s -p "Chiave di autenticazione Tailscale dell'host pubblico (non viene mostrata): " public_authkey
  printf '\n'
  [ -n "$public_authkey" ] || die "La chiave Tailscale dell'host pubblico è obbligatoria."
  write_secret ts_public_authkey "$public_authkey"
fi

# the tunnel's credentials: a placeholder without a domain, the file given when there is one
ensure_tunnel_secret
if [ -n "$tunnel_credentials" ]; then
  rm -f secrets/cloudflared_credentials
  (umask 077 && cat "$tunnel_credentials" >secrets/cloudflared_credentials)
fi

# The containers run as other users and read the secrets through bind mounts.
chown_secrets() { # chown_secrets uid files...
  local owner="$1"
  shift
  local file
  for file in "$@"; do
    if [ "$(id -u)" -eq 0 ]; then
      chown "$owner:$owner" "secrets/$file"
    else
      sudo -n chown "$owner:$owner" "secrets/$file" 2>/dev/null ||
        warn "non riesco a dare 'secrets/$file' all'utente $owner: rilancia con sudo."
    fi
  done
}
if [ "${INSTALL_SKIP_CHOWN:-0}" != "1" ]; then
  chown_secrets 10001 database_url database_migrator_url app_encryption_key better_auth_secret
  chown_secrets 70 postgres_password db_migrator_password db_runtime_password
  # cloudflared runs as its image's user
  [ -z "$tunnel_credentials" ] || chown_secrets 65532 cloudflared_credentials
fi
ensure_backup_secret
ensure_rotation_secrets

# 4) backup key (age): the private half is shown once and never stored here
if [ -z "$(env_get BACKUP_AGE_RECIPIENT)" ]; then
  age_output="$(age-keygen 2>/dev/null)"
  recipient="$(printf '%s\n' "$age_output" | sed -n 's/^# public key: //p')"
  private_key="$(printf '%s\n' "$age_output" | grep '^AGE-SECRET-KEY-')"
  if [ -z "$recipient" ] || [ -z "$private_key" ]; then
    die "age-keygen non ha prodotto una chiave valida."
  fi
  if [ "$noninteractive" = "1" ]; then
    [ -n "${INSTALL_AGE_KEY_OUT:-}" ] || die "Indica INSTALL_AGE_KEY_OUT."
    printf '%s\n' "$private_key" >"$INSTALL_AGE_KEY_OUT"
    chmod 600 "$INSTALL_AGE_KEY_OUT"
  else
    log ""
    log "Chiave privata dei backup (serve per ripristinarli, non sarà mostrata di nuovo):"
    log "  $private_key"
    log "Salvala ora nel gestore di password."
    confirmation=""
    while [ "$confirmation" != "salvata" ]; do
      read -r -p "Scrivi 'salvata' quando l'hai fatto: " confirmation
    done
  fi
  env_set BACKUP_AGE_RECIPIENT "$recipient"
fi

# 5) configuration (no secrets in .env)
[ -z "${INSTALL_BACKUP_DIR:-}" ] || env_set BACKUP_DIR "$INSTALL_BACKUP_DIR"
prepare_backup_dir
env_default IMAGE "${INSTALL_IMAGE:-ghcr.io/grecomatteo/feedway}"
env_default IMAGE_TAG "$image_tag"
env_set TS_HOSTNAME "$ts_hostname"
env_set BOOTSTRAP_OWNER_EMAIL "$owner_email"
env_set BOOTSTRAP_ORGANIZATION_NAME "$organization_name"
if [ -n "$domain" ]; then
  env_set COMPOSE_PROFILES public,tunnel
  env_set TS_PUBLIC_HOSTNAME "$ts_public_hostname"
  env_set FEEDWAY_DOMAIN "$domain"
  [ -z "$tunnel_id" ] || env_set CLOUDFLARED_TUNNEL_ID "$tunnel_id"
  env_set PANEL_ACCESS_TEAM "$access_team"
  env_set PANEL_ACCESS_AUD "$access_aud"
  # on Funnel only the files for Meta
  env_set TS_PUBLIC_SERVE serve-media.json
  # the panel is on internet: everyone signs in with a second factor (D-149 point 13)
  env_set REQUIRE_2FA all
elif [ "$public_host" = "1" ]; then
  env_set COMPOSE_PROFILES public
  env_set TS_PUBLIC_HOSTNAME "$ts_public_hostname"
elif [ "$public_before" = "1" ]; then
  # only what this script wrote: a PUBLIC_URL of another kind (a tunnel) stays
  env_set COMPOSE_PROFILES ""
  env_set PUBLIC_URL ""
fi
if [ -z "$domain" ] && [ -n "$domain_before" ]; then
  # back to Funnel for everything (docs/runbooks/dominio.md, «Tornare a Funnel»)
  for key in FEEDWAY_DOMAIN CLOUDFLARED_TUNNEL_ID PANEL_ACCESS_TEAM PANEL_ACCESS_AUD TS_PUBLIC_SERVE MEDIA_URL PANEL_SERVICE_URL; do
    env_set "$key" ""
  done
fi
if [ "$skip_tailscale" = "1" ]; then
  env_set COMPOSE_FILE "docker/compose.yml:docker/compose.ci.yml"
  env_set PANEL_URL "http://localhost:3000"
else
  # placeholder until Tailscale tells us the real name
  env_default PANEL_URL "http://localhost:3000"
fi

# 6) start
if [ "$skip_tailscale" = "1" ]; then
  log "Avvio di database e migrazioni…"
  dc up -d --wait postgres migrate
else
  log "Avvio di database, migrazioni e Tailscale…"
  dc up -d --wait postgres migrate tailscale

  dns_name="$(tailscale_dns_name tailscale)"
  [ -n "$dns_name" ] || die "Tailscale non ha un nome DNS: controlla la chiave e che HTTPS sia attivo nella rete Tailscale."
  if [ -n "$domain" ]; then
    # the tailnet's name stays as the panel's service door, without Access (ADR 029)
    env_set PANEL_URL "https://app.$domain"
    env_set PANEL_SERVICE_URL "https://${dns_name%.}"
  else
    env_set PANEL_URL "https://${dns_name%.}"
  fi

  if [ "$public_host" = "1" ]; then
    log "Avvio dell'host pubblico (Tailscale Funnel)…"
    dc up -d --wait tailscale-public
    public_dns="$(tailscale_dns_name tailscale-public)"
    [ -n "$public_dns" ] || die "Il nodo dell'host pubblico non ha un nome DNS: controlla la sua chiave."
    if [ -n "$domain" ]; then
      env_set PUBLIC_URL "https://pub.$domain"
      env_set MEDIA_URL "https://${public_dns%.}"
    else
      env_set PUBLIC_URL "https://${public_dns%.}"
    fi
    log "Funnel deve essere permesso a questo nodo nella policy del tailnet (docs/runbooks/media.md)."
  elif [ "$public_before" = "1" ]; then
    log "Spegnimento dell'host pubblico…"
    dc --profile public rm -s -f tailscale-public
  fi
fi

log "Avvio del pannello, del worker e del backup…"
dc up -d --wait web worker backup

if [ -n "$domain" ]; then
  log "Avvio del tunnel di Cloudflare per app.$domain e pub.$domain…"
  render_tunnel_config
  check_tunnel_config
  dc up -d --wait mcp
  # the rules and the credentials are single-file mounts: a running tunnel keeps the old ones
  dc up -d --wait --force-recreate cloudflared
elif [ -n "$domain_before" ]; then
  log "Spegnimento del tunnel di Cloudflare…"
  dc --profile tunnel rm -s -f cloudflared
fi

log ""
log "Fatto. Il pannello è raggiungibile su: $(env_get PANEL_URL)"
log "Salva nel gestore di password, accanto alla chiave dei backup, le chiavi dei dati:"
log "  sudo ./scripts/keys.sh export"
log "Senza di loro le copie del database non bastano per ripartire su una VPS nuova."
[ -z "$(env_get PUBLIC_URL)" ] || log "Host pubblico: $(env_get PUBLIC_URL)"
[ -z "$(env_get MEDIA_URL)" ] || log "File per Meta (Funnel): $(env_get MEDIA_URL)"
[ -z "$(env_get PANEL_SERVICE_URL)" ] || log "Porta di servizio del pannello (solo tailnet): $(env_get PANEL_SERVICE_URL)"
print_bootstrap_link
