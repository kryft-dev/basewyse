import { expoClient } from "@better-auth/expo/client";
import { magicLinkClient, organizationClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import { getItem, getItemAsync, setItem, setItemAsync } from "expo-secure-store";

const secureStore = { getItem, getItemAsync, setItem, setItemAsync };

/** The phone app's URL scheme, registered in app.json and trusted by the server. */
export const SCHEME = "basewyse";
/** Where the emailed link sends the phone: `basewyse://sign-in?token=…` (docs/api.md). */
export const SIGN_IN_CALLBACK = `${SCHEME}://sign-in`;

/** Each instance keeps its own session in SecureStore, so switching address never sends one server another's cookie. */
function storagePrefix(instance: string) {
  return `basewyse_${instance.replaceAll(/[^a-zA-Z0-9]/g, "_")}`;
}

/** Better Auth's Expo client for one instance: magic links and workspaces (docs/api.md). */
export function createAuth(instance: string) {
  return createAuthClient({
    baseURL: instance,
    plugins: [
      expoClient({ scheme: SCHEME, storagePrefix: storagePrefix(instance), storage: secureStore }),
      magicLinkClient(),
      organizationClient(),
    ],
  });
}

export type AuthClient = ReturnType<typeof createAuth>;
