import { defineConfig } from "vite-plus";

export default defineConfig({
  // The migrator ships in the Docker image as one file with its dependencies bundled in.
  pack: {
    entry: ["src/migrate.ts"],
    outDir: "dist",
    deps: { alwaysBundle: [/.*/], onlyBundle: ["drizzle-orm", "postgres"] },
  },
});
