# syntax=docker/dockerfile:1
# The website as one image: the pages, the TS copy of the API (Go's backup) and the
# phone web app at /app. The VPS runs it
# (docs: server/docs/RUNBOOK.md). Build context is the repository root:
#
#   docker build -f apps/web/Dockerfile --secret id=npm_token,env=NPM_GITHUB_TOKEN .
#
# No secret is baked in: every ARG below is public, already sent to each browser.
# Vercel does not use this file.

# --- the phone web app; rebuilt only when the app or packages/shared change ---
FROM node:22-trixie-slim AS pwa
WORKDIR /repo
COPY apps/mobile/package.json apps/mobile/package-lock.json apps/mobile/
COPY apps/mobile/scripts apps/mobile/scripts
RUN --mount=type=cache,target=/root/.npm npm ci --prefix apps/mobile --include=dev --no-audit --no-fund
COPY packages/shared packages/shared
COPY apps/mobile apps/mobile
ARG NEXT_PUBLIC_GOOGLE_CLIENT_ID=""
ARG EXPO_PUBLIC_API_URL=""
ARG EXPO_PUBLIC_SITE_URL=""
RUN export NEXT_PUBLIC_GOOGLE_CLIENT_ID EXPO_PUBLIC_API_URL EXPO_PUBLIC_SITE_URL; \
    for v in EXPO_PUBLIC_API_URL EXPO_PUBLIC_SITE_URL; do [ -n "$(printenv $v)" ] || unset $v; done; \
    node apps/mobile/scripts/export-pwa.mjs

# --- the website ---
FROM node:22-trixie-slim AS build
WORKDIR /repo
RUN npm install -g npm@11.6.2 --no-audit --no-fund
COPY package.json package-lock.json .npmrc ./
COPY apps/web/package.json apps/web/
COPY packages/db/package.json packages/db/
COPY packages/shared/package.json packages/shared/
RUN --mount=type=cache,target=/root/.npm --mount=type=secret,id=npm_token \
    NPM_GITHUB_TOKEN="$(cat /run/secrets/npm_token)" npm ci --include=dev --no-audit --no-fund
COPY packages packages
COPY guide-content guide-content
COPY apps/web apps/web
COPY --from=pwa /repo/apps/web/public/app apps/web/public/app
ARG SITE_URL=https://hostelpalika.com
ARG API_URL=https://api.hostelpalika.com
ARG R2_PUBLIC_URL=""
ARG NEXT_PUBLIC_GOOGLE_CLIENT_ID=""
ARG NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY=""
ARG NEXT_PUBLIC_VAPID_PUBLIC_KEY=""
ARG BUILD_HEAP_MB=6144
ENV NEXT_TELEMETRY_DISABLED=1
# Pages are prerendered from the live API, as on Vercel. An empty value is unset, not "".
RUN --mount=type=cache,target=/repo/apps/web/.next/cache \
    export WEB_STANDALONE=1 APP_URL="$SITE_URL" NEXT_PUBLIC_APP_URL="$SITE_URL" API_URL NEXT_PUBLIC_API_URL="$API_URL" \
      R2_PUBLIC_URL NEXT_PUBLIC_GOOGLE_CLIENT_ID NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY NEXT_PUBLIC_VAPID_PUBLIC_KEY \
      NODE_OPTIONS="--max-old-space-size=$BUILD_HEAP_MB"; \
    for v in R2_PUBLIC_URL NEXT_PUBLIC_GOOGLE_CLIENT_ID NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY NEXT_PUBLIC_VAPID_PUBLIC_KEY; do \
      [ -n "$(printenv $v)" ] || unset $v; done; \
    npm --prefix apps/web run build
# Laid out as deploy.sh and Caddy expect it: /out/_next/static is copied to a shared
# volume, so a tab opened before a roll-out still finds its files after it.
RUN mkdir -p /out/_next && cp -r apps/web/.next/static /out/_next/static

FROM node:22-trixie-slim
WORKDIR /app
# Owned by node: Next writes refreshed pages and resized photos under .next.
COPY --from=build --chown=node:node /repo/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/web/public apps/web/public
COPY --from=build --chown=node:node /out/_next/static apps/web/.next/static
COPY --chown=node:node apps/web/scripts/serve.mjs apps/web/serve.mjs
ARG REVISION=dev
LABEL org.opencontainers.image.source="https://github.com/softmato/hostelpalika" \
      org.opencontainers.image.revision="${REVISION}" \
      org.opencontainers.image.title="hostelpalika-web"
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000 REVISION=${REVISION}
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=4s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/api/v1/health`).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "apps/web/serve.mjs"]
