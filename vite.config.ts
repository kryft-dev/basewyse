import cloudflare from "@cloudflare/oxlint-config/vite-plus";
import { defineConfig } from "vite-plus";

export default defineConfig({
  staged: {
    "*": "vp check --fix",
  },
  fmt: { ignorePatterns: ["**/routeTree.gen.ts", "**/migrations/meta/**"] },
  lint: {
    extends: [cloudflare],
    env: cloudflare.env,
    ignorePatterns: [...cloudflare.ignorePatterns, "**/routeTree.gen.ts"],
    options: { typeCheck: true },
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: {
      "no-console": ["error", { allow: ["error"] }],
      "typescript/no-non-null-assertion": "off",
      "vite-plus/prefer-vite-plus-imports": "error",
    },
    overrides: [
      // TanStack Router redirects by throwing redirect(), which is not an Error.
      { files: ["apps/*/src/routes/**"], rules: { "typescript/only-throw-error": "off" } },
      // CrossWS rejects a socket upgrade by throwing a Response.
      { files: ["apps/app/src/server/socket.ts"], rules: { "typescript/only-throw-error": "off" } },
    ],
  },
  run: {
    cache: true,
  },
});
