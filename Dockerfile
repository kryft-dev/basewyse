# One image for every Basewyse install: Kryft's hosted basewyse.app and every self-hosted copy.

# Typst renders documents to PDF on the server (docs/adr/0015-documents-and-signing.md). One
# pinned release, checked against the checksums GitHub publishes for it: the static musl build,
# which runs on the Debian-based Node image below. Changing TYPST_VERSION means changing both
# checksums and TYPST_VERSION in packages/api/src/typst.ts.
FROM alpine:3.22 AS typst
ARG TARGETARCH
ARG TYPST_VERSION=0.15.1
RUN set -eu; \
    case "$TARGETARCH" in \
      amd64) arch=x86_64; sum=a6d077d0a95eed5a2eba715b2dae06be954f624ccbf85758a03f389ded33118c ;; \
      arm64) arch=aarch64; sum=5aa8d74a3d906e60ea12a66ac2f37f8eef1b14cbad7182a745e393a10c23dcee ;; \
      *) echo "No Typst build for $TARGETARCH" >&2; exit 1 ;; \
    esac; \
    apk add --no-cache xz; \
    wget -q -O /tmp/typst.tar.xz "https://github.com/typst/typst/releases/download/v$TYPST_VERSION/typst-$arch-unknown-linux-musl.tar.xz"; \
    echo "$sum  /tmp/typst.tar.xz" | sha256sum -c -; \
    tar -xJf /tmp/typst.tar.xz -C /tmp; \
    install -m 0755 "/tmp/typst-$arch-unknown-linux-musl/typst" /usr/local/bin/typst

FROM node:26-slim AS build
WORKDIR /repo
RUN npm install -g pnpm@12.25.1
COPY . .
RUN pnpm install --frozen-lockfile --ignore-scripts --filter "@basewyse/app..." --filter "@basewyse/db..."
RUN pnpm --filter @basewyse/app build && pnpm --filter @basewyse/db build && pnpm --filter @basewyse/api build

# Nitro bundles the server and its dependencies into .output. The migrator and job worker are
# bundled entry points, too, so the runtime needs no top-level node_modules.
FROM node:26-slim
WORKDIR /app
ENV NODE_ENV=production PORT=3000 MIGRATIONS_DIR=/app/migrations TYPST_BIN=/usr/local/bin/typst FILES_DIR=/app/files
COPY --from=typst /usr/local/bin/typst /usr/local/bin/typst
COPY --from=build /repo/apps/app/.output ./.output
COPY --from=build /repo/packages/db/dist/migrate.mjs ./migrate.mjs
COPY --from=build /repo/packages/api/dist ./jobs
COPY --from=build --chown=node:node /repo/packages/db/migrations ./migrations
# Uploaded files (records' statutory files) live here: mount a volume on it.
RUN mkdir -p /app/files && chown node:node /app/files
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s CMD node -e "fetch('http://localhost:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Apply pending migrations, then start. Set SKIP_MIGRATIONS=1 to run them some other way.
CMD ["sh", "-c", "[ -n \"$SKIP_MIGRATIONS\" ] || node migrate.mjs && exec node .output/server/index.mjs"]
