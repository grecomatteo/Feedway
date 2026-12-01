#!/usr/bin/env bash
# Single image, several commands: web | worker | mcp | migrate | backup | cli
set -euo pipefail

cd /app

case "${1:-}" in
  web) exec node apps/web/.output/server/index.mjs ;;
  worker) exec node apps/worker/dist/main.js ;;
  mcp) exec node apps/mcp/dist/main.js ;;
  migrate) exec node apps/worker/dist/migrate.js ;;
  # the nightly backup (plan 11, ADR 028)
  backup) exec node apps/worker/dist/backup.js ;;
  cli)
    shift
    exec node apps/worker/dist/cli.js "$@"
    ;;
  *)
    echo "Comando sconosciuto: '${1:-}'. Usa: web, worker, mcp, migrate, backup, cli." >&2
    exit 64
    ;;
esac
