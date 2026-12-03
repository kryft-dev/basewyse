# Liquid Glass on every platform

Basewyse uses one design language everywhere: Liquid Glass, as Apple introduced it in iOS 26. Panels, bars and controls are frosted glass floating over a soft background. Everything is rounded, with no sharp corners in the UI or the logo. Orange (`#F2542D`) marks the main action and money owed; ink (`#141416`) carries the text. The logo is the softened Block b ([design/logo/README.md](../../design/logo/README.md)).

How each platform gets there:

- **Web:** UI SDK behaviour ([ADR 0009](0009-ui-sdk-on-web-own-components-on-the-phone.md)) with our own glass styling in Tailwind and CSS variables, using `backdrop-filter`.
- **iOS:** native SwiftUI through Expo UI, with Apple's `glassEffect`, and Expo Router's native tabs for the floating glass tab bar.
- **Android:** Android has no system Liquid Glass, so we draw it ourselves with blur over the same layout. It does not follow Material 3.

Platform-native designs (shadcn on the web, Material 3 Expressive on Android) were drawn and rejected: one look across all three keeps the brand recognisable when most of it is glass and colour.

## Consequences

- Android blur is costly on older phones. Test on a low-end device before each release, and fall back to a solid translucent fill where blur is too slow or the system asks for reduced transparency.
- Glass must stay readable: text on glass needs a contrast check against the brightest part of the background behind it. Respect "reduce transparency" and "increase contrast" settings on every platform.
- iOS gets real glass only on iOS 26 and later. Older versions get the solid fallback.
- A white-labelled instance swaps the accent colour and logo, not the glass.
