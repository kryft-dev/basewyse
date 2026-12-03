import { defineConfig } from "vite-plus";

export default defineConfig({
  run: {
    tasks: {
      // Changes the database, so never cached.
      migrate: {
        command: "vpx --env-file-if-exists=../../apps/app/.env.local src/migrate.ts",
        cache: false,
      },
    },
  },
  // The migrator ships in the Docker image as one file with its dependencies bundled in.
  pack: {
    entry: ["src/migrate.ts"],
    outDir: "dist",
    deps: { alwaysBundle: [/.*/], onlyBundle: ["drizzle-orm", "postgres"] },
  },
});
