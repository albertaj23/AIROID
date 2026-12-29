# Nexus hub image (online service). Build from the repository root:  docker build -t nexus-hub .
# Railway finds this file by itself; keep the name "Dockerfile" with a capital D.
#
# node:22-slim, not alpine: better-sqlite3 and @node-rs/argon2 are native modules. The glibc
# prebuilds are the ones CI tests. Nothing secret goes into the image: keys and passwords come
# from the environment at run time. .dockerignore keeps .env, data/, .git and test files out.

# ---- build: compile what the hub and the dashboard need -----------------------------------
FROM node:22-slim AS build
WORKDIR /src
RUN npm install -g pnpm@12.30.1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY contracts contracts
COPY packages/udp-protocol packages/udp-protocol
COPY web web
COPY backend backend
# The filters install only the hub and dashboard closures (harness, relay and devices are not copied).
RUN pnpm install --frozen-lockfile --filter "@nexus/backend..." --filter "@nexus/web..."
RUN pnpm --filter @nexus/contracts build \
  && pnpm --filter @nexus/udp-protocol build \
  && pnpm --filter @nexus/web build \
  && pnpm --filter @nexus/backend build
# Production-only backend folder: package.json, dist/, migrations/ (its "files" list) and the
# runtime dependencies. pnpm copies the two workspace packages in whole, so their sources,
# generator scripts and test fixtures are removed here.
RUN pnpm --filter @nexus/backend deploy --prod /out/backend \
  && rm -f /out/backend/pnpm-lock.yaml /out/backend/pnpm-workspace.yaml \
  && rm -rf /out/backend/node_modules/@nexus/contracts/src \
  /out/backend/node_modules/@nexus/contracts/fixtures \
  /out/backend/node_modules/@nexus/contracts/scripts \
  /out/backend/node_modules/@nexus/contracts/vitest.config.ts \
  /out/backend/node_modules/@nexus/udp-protocol/test-vectors.json \
  && mkdir -p /out/web \
  && cp -r web/dist /out/web/dist

# ---- runtime: the hub only -----------------------------------------------------------------
FROM node:22-slim
ENV NODE_ENV=production \
  NEXUS_DATA_DIR=/data \
  NEXUS_WEB_DIST=/app/web/dist
WORKDIR /app
# Layout the backend expects: migrations at backend/migrations (MIGRATIONS_DIR, relative to
# dist/database) and the dashboard at web/dist (NEXUS_WEB_DIST).
COPY --from=build /out/backend ./backend
COPY --from=build /out/web ./web
# Database and secret.key live here. The directory is owned by the node user, so a new named
# volume copies that owner. Railway mounts volumes as root instead: see docs/DEPLOY.md, which
# sets RAILWAY_RUN_UID=0 (Railway's documented workaround for non-root images).
RUN mkdir /data && chown node:node /data
USER node
EXPOSE 3000
# Exec form: node runs as PID 1 and receives SIGTERM from `docker stop` or a redeploy, so the
# hub can close its sockets and exit cleanly.
CMD ["node", "backend/dist/index.js"]
