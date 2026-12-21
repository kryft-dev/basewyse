# Basewyse for Android and iOS

The phone app: Expo with Expo Router. It talks to any Basewyse instance through the same API and realtime socket as the web app ([docs/api.md](../../docs/api.md)). Read [AGENTS.md](AGENTS.md) before changing it.

## Run it

The app uses native modules (SecureStore, blur, glass), so it needs a development build, not Expo Go.

```sh
# From the repo root: the backing services and the web app, which is also the API.
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d postgres valkey mailpit
vp run @basewyse/db#migrate
vp run dev

# Then, in apps/mobile, with an emulator running or a phone plugged in:
npx expo run:android      # builds, installs and starts Metro
```

The sign-in screen starts with the dev server's address: `http://10.0.2.2:3000` on the Android emulator, `http://localhost:3000` on the iOS simulator. Set `EXPO_PUBLIC_BASEWYSE_URL` to use another. The web dev server listens on `127.0.0.1`, which the emulator reaches as `10.0.2.2`.

## Signing in on an emulator

Ask for a link in the app, then find it in Mailpit at http://localhost:58025. The emailed link opens the web page, which hands the token to the app. The link points at `BETTER_AUTH_URL`, `http://localhost:3000` in dev, so run `adb reverse tcp:3000 tcp:3000` before opening it in the emulator's Chrome. An emulator image's own Chrome can be too old to run the page's script (Chrome 74 cannot); tap "Open the Basewyse app", which works without it. You can also skip the page and open the app's link directly:

```sh
adb shell am start -a android.intent.action.VIEW -d "basewyse://sign-in?token=<token from the email>"
```

After sign-in, an invitation sent to that email address appears in **Your invitations**. Accept it to open the client portal or the team workspace.

For self-hosted installations, update the Basewyse server before updating phones to this release. The phone app checks for pending invitations during sign-in and uses the updated server to retry acceptance if the connection drops. If the app asks you to update the server, have the installation administrator follow the [server upgrade steps](../../README.md#upgrade), then tap **Try again**.

## Layout

```
src/app          screens (Expo Router): sign-in, workspace, (tabs), new-task, profile, projects, pipeline, channels
src/components   Glass, the Android tab bar, buttons, fields, icons, the logo
src/lib          session (Better Auth Expo client), the typed API client, the inbox and its socket, chat words
```

The Chat tab lists the channels you are in with their unread counts; a channel opens over the tabs, and a project's page links to its internal and client channels. Projects and the Pipeline are reached from the profile menu (the round button top right), since the four tabs are the approved Inbox, My work, Chat and Money.

## Look

Liquid Glass ([ADR 0013](../../docs/adr/0013-liquid-glass-on-every-platform.md)). `Glass` in `src/components/glass.tsx` is the one panel: Apple's glass on iOS 26 and later, blur on Android 12 and later where a blur target is given (the tab bar), and a translucent fill everywhere else. "Reduce transparency" on iOS and "High contrast text" on Android make it solid. iOS uses the system's native tabs; Android draws its own floating bar, since Android's native tabs are Material.
