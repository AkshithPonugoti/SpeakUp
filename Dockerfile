# syntax=docker/dockerfile:1.7

FROM node:24-bookworm-slim AS build

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
WORKDIR /app

RUN corepack enable && corepack prepare pnpm@11.8.0 --activate

COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @workspace/api-server run build \
    && pnpm --filter @workspace/speakup run build

FROM node:24-bookworm-slim AS api

ENV NODE_ENV=production
ENV PORT=8080
ENV STORAGE_ROOT=/var/lib/speakup
WORKDIR /app

# Keep the workspace dependency graph because the guarded empty-database bootstrap
# uses the checked-in Drizzle schema and drizzle-kit before the API starts.
COPY --from=build --chown=node:node /app /app
RUN mkdir -p /var/lib/speakup && chown node:node /var/lib/speakup

USER node
EXPOSE 8080

CMD ["sh", "-c", "node scripts/migrate-evolution.mjs --initialize && exec node --enable-source-maps artifacts/api-server/dist/index.mjs"]

FROM nginx:1.28-alpine AS web

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/artifacts/speakup/dist/public /usr/share/nginx/html

EXPOSE 80
