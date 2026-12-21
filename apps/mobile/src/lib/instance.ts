import { getItemAsync, setItemAsync } from "expo-secure-store";
import { Platform } from "react-native";

const INSTANCE_KEY = "basewyse.instance";

/**
 * Where the app looks for Basewyse until someone types another address. In development that is
 * `vp run dev` on this computer: the Android emulator reaches it at 10.0.2.2.
 */
export const DEFAULT_INSTANCE =
  process.env.EXPO_PUBLIC_BASEWYSE_URL ??
  (__DEV__ ? (Platform.OS === "android" ? "http://10.0.2.2:3000" : "http://localhost:3000") : "");

/** Turns what someone typed into an instance origin, or null if it is not an address. */
export function normalizeInstance(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) {
    return null;
  }
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(withScheme);
    if (!url.hostname) {
      return null;
    }
    return `${url.protocol}//${url.host}`;
  } catch {
    return null;
  }
}

export const loadInstance = () => getItemAsync(INSTANCE_KEY);
export const saveInstance = (instance: string) => setItemAsync(INSTANCE_KEY, instance);
