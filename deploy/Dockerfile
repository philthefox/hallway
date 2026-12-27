# Build from the repository root: docker build -f deploy/Dockerfile -t virtual-office .
# One container: the server, which also serves the built client. Used by deploy/docker-compose.yml
# and by Railway (railway.json at the root names this file).
# Base images are pinned by digest: a rebuild gets exactly what was tested, not whatever the tag points at that day.
# To update: `docker buildx imagetools inspect node:24-slim`, and take the digest of the index.
FROM node:24-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS build
WORKDIR /app
RUN corepack enable
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages packages
COPY apps/server apps/server
COPY apps/client apps/client
# The layout. A seating file (maps/*.seating.json, names and addresses of people) is kept out of
# the image by .dockerignore: mount one and name it in SEATING_PATH, see README.
COPY maps maps
RUN pnpm install --frozen-lockfile --filter @vo/server... --filter @vo/client...
RUN pnpm --filter @vo/client build

# What the server runs with and nothing else: the same sources, the dependencies of production only (no vitest, no
# TypeScript, no build tools of the client). tsx is one of them: node loads the TypeScript sources through it.
FROM node:24-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS prune
WORKDIR /app
RUN corepack enable
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/server apps/server
COPY maps maps
RUN pnpm install --frozen-lockfile --prod --filter @vo/server...

FROM node:24-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202
WORKDIR /app
# PORT is the default only: a platform that names a port of its own (Railway) overrides it, and the
# server listens on whatever PORT says, on every interface.
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8787 STATIC_DIR=/app/apps/client/dist DB_PATH=/data/office.sqlite
# The zone of the office's clock: entries for whole days in a calendar are days of this zone. A
# default like PORT: TZ in the environment of the container says otherwise.
ENV TZ=Europe/Berlin
COPY --from=prune /app /app
COPY --from=build /app/apps/client/dist /app/apps/client/dist
# The server's folder is where it runs from: `--import tsx` is resolved from the working directory, and tsx is a
# dependency of the server (apps/server/node_modules), not of the root. The pruned install has no /app/node_modules/tsx.
WORKDIR /app/apps/server
COPY deploy/entrypoint.sh /usr/local/bin/office-entrypoint
RUN chmod 755 /usr/local/bin/office-entrypoint && mkdir /data && chown node:node /data && setpriv --version
# No VOLUME line and no USER line, on purpose. Railway refuses images that declare a volume, and it
# mounts its volumes owned by root, where the user "node" could not write. So the container starts
# as root, the entrypoint hands the folder of the database to "node" and then becomes "node": the
# server itself never runs as root. Mount a volume at /data (compose does, Railway is told to).
EXPOSE 8787
# Healthy means ready: the process is up and the database can be read and written. Railway does not
# look at this line, it asks GET /readyz itself (railway.json).
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/readyz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
ENTRYPOINT ["office-entrypoint"]
# One process: node loads the TypeScript sources itself. The entrypoint replaces itself with it
# (exec), so signals of the platform reach the server and not a wrapper around it.
CMD ["node", "--import", "tsx", "src/main.ts"]
