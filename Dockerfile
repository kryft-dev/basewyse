# One image for every Basewyse install: Kryft's hosted basewyse.app and every self-hosted copy.

FROM node:26-slim AS build
WORKDIR /repo
RUN npm install -g pnpm@12.25.1
COPY . .
RUN pnpm install --frozen-lockfile --ignore-scripts --filter "@basewyse/app..." --filter "@basewyse/db..."
RUN pnpm --filter @basewyse/app build && pnpm --filter @basewyse/db build

# Nitro bundles the server and its dependencies into .output, and the migrator is one bundled
# file, so the runtime needs no node_modules.
FROM node:26-slim
WORKDIR /app
ENV NODE_ENV=production PORT=3000 MIGRATIONS_DIR=/app/migrations
COPY --from=build /repo/apps/app/.output ./.output
COPY --from=build /repo/packages/db/dist/migrate.mjs ./migrate.mjs
COPY --from=build /repo/packages/db/migrations ./migrations
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s CMD node -e "fetch('http://localhost:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Apply pending migrations, then start. Set SKIP_MIGRATIONS=1 to run them some other way.
CMD ["sh", "-c", "[ -n \"$SKIP_MIGRATIONS\" ] || node migrate.mjs && exec node .output/server/index.mjs"]
