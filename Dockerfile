# Fixo API. Build context is the repo root (npm workspaces):
#   docker build -t fixo-api .
# Not tested in the authoring environment (no Docker there); CI/Render is the first real build.
FROM node:22-slim AS base
WORKDIR /app
# Prisma's engines need OpenSSL.
RUN apt-get update -y && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*

FROM base AS build
COPY package.json package-lock.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY packages/shared/package.json packages/shared/
RUN npm ci --workspace @fixo/api --workspace @fixo/shared --include-workspace-root
COPY packages/shared packages/shared
COPY apps/api apps/api
# prisma.config.ts insists on DATABASE_URL even though `prisma generate` never connects, and Render
# does not pass service env vars to the build. A placeholder, set for this one command only.
RUN DATABASE_URL="postgresql://build:build@localhost:5432/build" npm run db:generate -w @fixo/api \
 && npm run build -w @fixo/api

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=build /app/package.json /app/package-lock.json /app/tsconfig.base.json ./
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/packages/shared packages/shared
COPY --from=build /app/apps/api apps/api
WORKDIR /app/apps/api
USER node
EXPOSE 3000
# Applies migrations (including the raw-SQL no_overlap one), then starts the API.
# Render restarts the service on failure; a failed migration stops the boot.
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/index.js"]
