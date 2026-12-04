/**
 * What the emailed sign-in page (`/sign-in/link`) does with a link. Kept free of server code so
 * the page can import it in the browser. See docs/api.md, "Signing in".
 */

/** The scheme the phone app registers, so magic links and redirects can open it. */
export const PHONE_SCHEME = "basewyse://";

/** The phone app's Android package, named in intent:// links so Chrome opens it and no other. */
export const ANDROID_PACKAGE = "com.basewyse.app";

/** Where the sign-in page sends a failed web sign-in, with Better Auth's `error` added. */
export const LINK_ERROR_PATH = "/sign-in/link";

export type LinkHandoff =
  /** No token: nothing to sign in with. */
  | { kind: "none" }
  /**
   * The phone app asked for the link. The token goes to the app unspent: `appURL` on any phone,
   * `intentURL` on Android, which Chrome opens more reliably and which falls back to
   * `fallbackURL` (this page, saying the app is missing) when the app is not installed.
   */
  | { kind: "phone"; token: string; appURL: string; intentURL: (fallbackURL: string) => string }
  /**
   * The web app asked for the link: the page spends the token, by script or, without one, by a
   * form the person submits to `action` with `fields`. A form, not a link, so scanners that
   * follow the page's links still cannot spend it. Better Auth then sets the session cookie and
   * redirects to `callbackURL`, or to LINK_ERROR_PATH with `error` added.
   */
  | {
      kind: "web";
      token: string;
      callbackURL: string;
      action: string;
      fields: { token: string; callbackURL: string; errorCallbackURL: string };
    };

/** A web callback must stay on this instance: a path, never another site. */
function sameSitePath(callbackURL: string | undefined) {
  if (
    callbackURL?.startsWith("/") &&
    !callbackURL.startsWith("//") &&
    !callbackURL.includes("\\")
  ) {
    return callbackURL;
  }
  return "/";
}

export function linkHandoff(
  token: string | undefined,
  callbackURL: string | undefined,
): LinkHandoff {
  if (!token) {
    return { kind: "none" };
  }
  if (callbackURL?.startsWith(PHONE_SCHEME)) {
    const app = new URL(callbackURL);
    app.searchParams.set("token", token);
    const appURL = app.toString();
    // basewyse://sign-in?token=… becomes intent://sign-in?token=…#Intent;scheme=basewyse;…;end
    const rest = appURL.slice(PHONE_SCHEME.length);
    const scheme = PHONE_SCHEME.slice(0, -"://".length);
    return {
      kind: "phone",
      token,
      appURL,
      intentURL: (fallbackURL) =>
        `intent://${rest}#Intent;scheme=${scheme};package=${ANDROID_PACKAGE};` +
        `S.browser_fallback_url=${encodeURIComponent(fallbackURL)};end`,
    };
  }
  const path = sameSitePath(callbackURL);
  return {
    kind: "web",
    token,
    callbackURL: path,
    action: "/api/auth/magic-link/verify",
    fields: { token, callbackURL: path, errorCallbackURL: LINK_ERROR_PATH },
  };
}

/** A phone or tablet, which may have the app; anything else is a computer, which cannot. */
export function isPhone(userAgent: string, maxTouchPoints = 0) {
  if (/Android|iPhone|iPad|iPod/i.test(userAgent)) {
    return true;
  }
  // iPadOS asks for the desktop site and says it is a Mac, but a Mac has no touch screen.
  return /Macintosh/.test(userAgent) && maxTouchPoints > 1;
}

export function isAndroid(userAgent: string) {
  return /Android/i.test(userAgent);
}
