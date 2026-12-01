# syntax=docker/dockerfile:1@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
ARG NODE_IMAGE=node:24-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530

FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm CI=true
ENV PATH=$PNPM_HOME:$PATH
# same pnpm as `packageManager` in package.json (Renovate keeps both in step)
RUN npm install --global pnpm@12.23.0
WORKDIR /repo

# 1) download every dependency from the lockfile only: cached until the lockfile changes
FROM base AS fetch
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm fetch

# 2) offline install, build, and production-only copies of the worker and the MCP server
FROM fetch AS build
COPY . .
# `pnpm fetch` already checked the lockfile against the supply-chain policies online; offline
# that check would need the registry metadata, which fetch does not keep.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --offline --frozen-lockfile --ignore-scripts --trust-lockfile
RUN pnpm exec turbo run build --filter=@app/web --filter=@app/worker --filter=@app/mcp
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm --filter @app/worker --config.node-linker=hoisted deploy --prod --legacy /out/worker \
    && pnpm --filter @app/mcp --config.node-linker=hoisted deploy --prod --legacy /out/mcp

# 3) the system tools of the image: ffmpeg for the worker, and for the backup (ADR 028)
#    `pg_dump`/`pg_restore` of Postgres 18, from the PGDG repository (Debian 12 has 16 only;
#    the major version is pinned, the minor follows the repository like Debian's packages), and
#    `age`. The CI runs the integration tests with this same stage (scripts/ci/media-tools.sh),
#    so they test the versions the image uses (plan 04 Task 10).
#    docker/pgdg.asc is the repository's key (fingerprint B97B 0AFC AA1A 47F0 44F2 44A0 7FCC
#    7D46 ACCC 4CF8), copied from the official image postgres:18-bookworm, which checks it.
FROM ${NODE_IMAGE} AS media-tools
COPY docker/pgdg.asc /usr/share/keyrings/pgdg.asc
RUN echo 'deb [ signed-by=/usr/share/keyrings/pgdg.asc ] http://apt.postgresql.org/pub/repos/apt bookworm-pgdg main 18' \
      > /etc/apt/sources.list.d/pgdg.list \
    && apt-get update \
    && apt-get upgrade --yes \
    && apt-get install --no-install-recommends --yes ffmpeg postgresql-client-18 age \
    && rm -rf /var/lib/apt/lists/*
# the programs themselves, not Debian's wrapper that picks a version
ENV PATH=/usr/lib/postgresql/18/bin:$PATH

# 4) runtime
FROM media-tools AS runtime
ARG APP_VERSION=0.0.0-dev
ENV NODE_ENV=production APP_VERSION=${APP_VERSION} HOST=0.0.0.0 PORT=3000
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
       /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
       /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-* \
    && groupadd --gid 10001 app \
    && useradd --uid 10001 --gid 10001 --no-create-home --shell /usr/sbin/nologin app \
    && mkdir -p /media /backups /backup-work \
    && chown 10001:10001 /media /backups /backup-work
WORKDIR /app
COPY --from=build /out/worker/node_modules ./apps/worker/node_modules
COPY --from=build /repo/apps/worker/dist ./apps/worker/dist
COPY --from=build /repo/apps/worker/package.json ./apps/worker/package.json
COPY --from=build /out/mcp/node_modules ./apps/mcp/node_modules
COPY --from=build /repo/apps/mcp/dist ./apps/mcp/dist
COPY --from=build /repo/apps/mcp/package.json ./apps/mcp/package.json
COPY --from=build /repo/apps/web/.output ./apps/web/.output
COPY docker/entrypoint.sh /usr/local/bin/entrypoint.sh
USER 10001:10001
EXPOSE 3000
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
CMD ["web"]
