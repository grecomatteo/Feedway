#!/usr/bin/env bash
# The production compose file keeps its hardening (security review 1.0, 11.1 and 11.2): every
# service drops all capabilities and cannot gain privileges, the app's services have a read-only
# root, and the MCP server, reached from internet, holds no secret but its database connection.
# Needs docker compose and jq; reads only the file, starts nothing.
set -euo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
compose="${1:-$repo/docker/compose.yml}"

# the variables compose requires, with made-up values: only the structure is read here
config="$(PANEL_URL=http://localhost BACKUP_DIR=/tmp BACKUP_AGE_RECIPIENT=age1x COMPOSE_PROFILES=public,tunnel \
  docker compose --project-directory "$repo" -f "$compose" config --format json)"

failed=0
fail() { echo "FAIL $1"; failed=1; }

# services that need a capability back, and which: anything else is a failure
declare -A allowed_caps=(
  [postgres]='CHOWN,DAC_OVERRIDE,FOWNER,SETGID,SETUID' # its entrypoint fixes the data folder
  [tailscale]='DAC_READ_SEARCH'        # reads its auth key, a file of the installing user
  [tailscale-public]='DAC_READ_SEARCH' # the same
)
# services whose root stays writable, and why
declare -A writable_root=(
  [postgres]='the official image writes its socket and init files outside the volume'
)

for svc in $(jq -r '.services | keys[]' <<<"$config"); do
  s="$(jq -c --arg s "$svc" '.services[$s]' <<<"$config")"
  [ "$(jq -r '(.cap_drop // []) | index("ALL") != null' <<<"$s")" = true ] ||
    fail "$svc: cap_drop [ALL] missing"
  caps="$(jq -r '(.cap_add // []) | sort | join(",")' <<<"$s")"
  [ "$caps" = "${allowed_caps[$svc]:-}" ] || fail "$svc: cap_add is [$caps]"
  jq -e '(.security_opt // []) | index("no-new-privileges:true") != null' <<<"$s" >/dev/null ||
    fail "$svc: no-new-privileges missing"
  if [ -z "${writable_root[$svc]:-}" ]; then
    [ "$(jq -r '.read_only // false' <<<"$s")" = true ] || fail "$svc: read_only missing"
  fi
done

mcp_secrets="$(jq -r '[.services.mcp.secrets[].source] | sort | join(",")' <<<"$config")"
[ "$mcp_secrets" = database_url ] || fail "mcp: secrets are [$mcp_secrets], only database_url"
jq -e '.services.mcp.environment | (.APP_ENCRYPTION_KEY_FILE // "") == "" and (.APP_ENCRYPTION_KEYS_FILE // "") == ""' \
  <<<"$config" >/dev/null || fail "mcp: points at an encryption key file"

# the Cloudflare tunnel (ADR 029): it shares a network with the web and the MCP server only, one
# without internet, and goes out on a network of its own; it holds no secret but its credentials
cf_networks="$(jq -r '[.services.cloudflared.networks | keys[]] | sort | join(",")' <<<"$config")"
[ "$cf_networks" = "tunnel,tunnel-egress" ] || fail "cloudflared: networks are [$cf_networks]"
jq -e '.networks.tunnel.internal == true' <<<"$config" >/dev/null || fail "tunnel: not internal"
for svc in $(jq -r '.services | keys[]' <<<"$config"); do
  case "$svc" in web | mcp | cloudflared) continue ;; esac
  jq -e --arg s "$svc" '.services[$s].networks | has("tunnel") or has("tunnel-egress") | not' \
    <<<"$config" >/dev/null || fail "$svc: on the tunnel's networks"
done
cf_secrets="$(jq -r '[.services.cloudflared.secrets[].source] | join(",")' <<<"$config")"
[ "$cf_secrets" = cloudflared_credentials ] || fail "cloudflared: secrets are [$cf_secrets]"

[ "$failed" -eq 0 ] && echo "PASS compose policy"
exit "$failed"
