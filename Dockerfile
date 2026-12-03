# One image for every Basewyse install: Kryft's hosted basewyse.app and every self-hosted copy.

FROM node:26-slim AS build
WORKDIR /repo
RUN npm install -g pnpm@12.25.1
COPY . .
RUN pnpm install --frozen-lockfile --ignore-scripts --filter "@basewyse/app..."
RUN pnpm --filter @basewyse/app build

# Nitro bundles the server and its dependencies into .output, so the runtime needs no node_modules.
FROM node:26-slim
WORKDIR /app
ENV NODE_ENV=production PORT=3000
COPY --from=build /repo/apps/app/.output ./.output
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://localhost:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", ".output/server/index.mjs"]
