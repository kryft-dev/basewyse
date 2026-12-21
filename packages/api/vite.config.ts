import { existsSync } from "node:fs";

import { defineConfig } from "vite-plus";

// The tests use the same local services as `vp run dev`, configured in apps/app/.env.local.
const devEnv = new URL("../../apps/app/.env.local", import.meta.url);
if (existsSync(devEnv)) {
  process.loadEnvFile(devEnv);
}

export default defineConfig({
  // Both talk to live services, so their results must never come from the cache.
  run: {
    tasks: {
      test: { command: "vp test run", cache: false },
      smoke: { command: "vpx scripts/smoke.ts", cache: false },
      worker: {
        command: "vpx --env-file-if-exists=../../apps/app/.env.local scripts/worker.ts",
        cache: false,
      },
    },
  },
  test: {
    include: ["test/**/*.test.ts"],
    // The tests run against the real Postgres and Valkey from docker-compose.dev.yml.
    fileParallelism: false,
    testTimeout: 20_000,
  },
  pack: {
    entry: { worker: "scripts/worker.ts" },
    outDir: "dist",
    deps: { alwaysBundle: [/.*/] },
  },
});
