import { devtools } from "@tanstack/devtools-vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import tailwindcss from "@tailwindcss/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite-plus";

export default defineConfig({
  resolve: { tsconfigPaths: true },
  plugins: [
    devtools(),
    nitro({
      features: { websocket: true },
      // The realtime socket lives beside the app (ADR 0008).
      handlers: [{ route: "/api/socket", handler: "./src/server/socket.ts" }],
      // Refuses to start in production with unsafe settings, such as the example auth secret.
      plugins: ["./src/server/startup.ts"],
    }),
    tailwindcss(),
    tanstackStart(),
    viteReact(),
  ],
});
