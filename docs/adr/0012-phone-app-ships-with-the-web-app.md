# Phone app ships with the web app

The phone app (`apps/mobile`, Expo with Expo Router) is built alongside the web app, not after it, and goes to the Play Store as early as possible. Its package name is `com.basewyse.app` on Android and iOS. It talks to any Basewyse instance, hosted or self-hosted, through the oRPC API and the realtime socket. It has no web target, because the web app already is one. Its screens use Liquid Glass: native SwiftUI glass through Expo UI on iOS, our own blur on Android ([ADR 0013](0013-liquid-glass-on-every-platform.md)).

## Consequences

- A Play package name can never change after the first upload, so `com.basewyse.app` is final once published.
- Store builds go through EAS, which is not set up yet.
