# Build from the repository root:  docker build -f relay/Dockerfile -t nexus-relay .
FROM node:22-alpine AS build
WORKDIR /src
RUN npm install -g pnpm@12.30.1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY contracts/package.json contracts/
COPY packages/udp-protocol packages/udp-protocol
COPY relay relay
RUN pnpm install --frozen-lockfile --filter "@nexus/relay..." \
  && pnpm --filter @nexus/udp-protocol build \
  && pnpm --filter @nexus/relay build

# The relay has no third-party dependencies: its own output plus @nexus/udp-protocol.
FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /src/relay/package.json ./
COPY --from=build /src/relay/dist dist
COPY --from=build /src/packages/udp-protocol/package.json node_modules/@nexus/udp-protocol/
COPY --from=build /src/packages/udp-protocol/dist node_modules/@nexus/udp-protocol/dist
USER node
EXPOSE 5685/udp
CMD ["node", "dist/main.js"]
