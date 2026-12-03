import { defineConfig } from "vite-plus";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // The tests run against the real Postgres and Valkey from docker-compose.dev.yml.
    fileParallelism: false,
    testTimeout: 20_000,
  },
});
