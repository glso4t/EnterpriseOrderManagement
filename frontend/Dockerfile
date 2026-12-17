# syntax=docker/dockerfile:1

# ================================================
# STAGE 1 - REACT AND TYPESCRIPT BUILD
# ================================================

FROM node:24-bookworm-slim AS build

WORKDIR /app

# Cache dependency installation.
COPY package.json package-lock.json ./

RUN npm ci --include=dev

# Copy the files required by the Vite build.
COPY . .

# Build the frontend for same-origin API requests.
ENV VITE_API_BASE_URL=/

RUN npm run build


# ================================================
# STAGE 2 - NGINX RUNTIME
# ================================================

FROM nginx/nginx-unprivileged:stable AS runtime

# Copy the Nginx reverse proxy configuration.
COPY nginx/default.conf /etc/nginx/conf.d/default.conf

# Copy only the generated frontend assets.
COPY --from=build /app/dist/ /usr/share/nginx/html/

# The selected unprivileged image includes curl.
RUN test -x /usr/bin/curl

# Explicitly retain non-root execution.
USER 101

EXPOSE 8080 8443

# Infrastructure liveness probe.
HEALTHCHECK --interval=10s --timeout=5s --start-period=20s --retries=3 \
    CMD code="$(curl --noproxy '*' --silent --show-error --max-time 3 --output /dev/null --write-out '%{http_code}' http://127.0.0.1:8080/health/live)" && test "$code" = "200"

# Nginx uses SIGQUIT for graceful shutdown.
STOPSIGNAL SIGQUIT

ENTRYPOINT ["nginx"]

CMD ["-g", "daemon off;"]