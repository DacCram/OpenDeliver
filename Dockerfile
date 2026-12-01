# ---- Builder Stage ----
FROM node:22-bookworm-slim AS builder

WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/backend/package.json apps/backend/
COPY apps/frontend/package.json apps/frontend/

RUN npm ci

COPY packages/shared packages/shared
COPY apps/backend apps/backend
COPY apps/frontend apps/frontend

RUN npm run build

# ---- Runner Stage ----
FROM node:22-bookworm-slim AS runner

WORKDIR /app

ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/backend/package.json apps/backend/
COPY apps/frontend/package.json apps/frontend/

RUN npm ci --omit=dev && npm cache clean --force

RUN apt-get update \
  && apt-get install -y --no-install-recommends xvfb \
  && rm -rf /var/lib/apt/lists/* \
  && npx patchright install-deps chromium \
  && npx patchright install chromium \
  && chmod -R o+rx /ms-playwright

COPY --from=builder /app/packages/shared/dist packages/shared/dist
COPY --from=builder /app/apps/backend/dist apps/backend/dist
COPY --from=builder /app/apps/frontend/dist apps/frontend/dist
COPY --from=builder /app/apps/backend/selectors apps/backend/selectors
COPY --from=builder /app/apps/backend/drizzle apps/backend/drizzle

RUN mkdir -p /data/states && chown -R node:node /app /data

USER node

ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0
ENV DATA_DIR=/data
ENV DATABASE_URL=file:/data/opendeliver.db
ENV STORAGE_STATE_DIR=/data/states

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://localhost:3000/healthz').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "apps/backend/dist/server.js"]
