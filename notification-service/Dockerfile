# syntax=docker/dockerfile:1


# ==================================================
# STAGE 1 - TYPESCRIPT BUILD
# ==================================================

FROM node:24-bookworm-slim AS build

WORKDIR /app

# Copy dependency manifests first.
COPY package.json package-lock.json ./

# Install production and development dependencies.
RUN npm ci --include=dev

# Copy TypeScript configuration and source files.
COPY tsconfig.json ./
COPY src/ ./src/

# Compile TypeScript into JavaScript.
RUN npm run build


# ==================================================
# STAGE 2 - PRODUCTION DEPENDENCIES
# ==================================================

FROM node:24-bookworm-slim AS production-deps

WORKDIR /app

# Install only runtime dependencies.
COPY package.json package-lock.json ./

RUN npm ci --omit=dev


# ==================================================
# STAGE 3 - FINAL RUNTIME IMAGE
# ==================================================

FROM node:24-bookworm-slim AS runtime

USER root

WORKDIR /app

# Default runtime configuration.
ENV NODE_ENV=production \
    INBOX_DB_PATH=/data/inbox.db \
    HEALTH_PORT=3001 \
    SHUTDOWN_TIMEOUT_SECONDS=30

# Preserve package.json for ECMAScript Modules.
COPY package.json ./

# Copy only compiled JavaScript.
COPY --from=build /app/dist/ ./dist/

# Copy only production dependencies.
COPY --from=production-deps /app/node_modules/ ./node_modules/

# Prepare the persistent SQLite directory.
# The built-in node user must be able to write here.
RUN mkdir -p /data \
    && touch /data/.volume-initialized \
    && chown -R node:node /data \
    && chmod 0750 /data

# Run the application with limited privileges.
USER node

# The health server listens on the container loopback.
# Use the built-in Node.js fetch API.
HEALTHCHECK --interval=10s --timeout=5s --start-period=20s --retries=3 \
    CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.HEALTH_PORT + '/health/live', { redirect: 'error', signal: AbortSignal.timeout(3000) }).then(async response => { await response.arrayBuffer(); process.exitCode = response.status === 200 ? 0 : 1; }).catch(() => { process.exitCode = 1; });"]

# Request graceful termination when stopping the container.
STOPSIGNAL SIGTERM

# Run compiled JavaScript directly.
ENTRYPOINT ["node", "dist/index.js"]