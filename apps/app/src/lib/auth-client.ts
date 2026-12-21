import { magicLinkClient, organizationClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

// Better Auth in the browser. Same origin, so the session cookie goes along by itself.
export const authClient = createAuthClient({
  basePath: "/api/auth",
  plugins: [magicLinkClient(), organizationClient()],
});
