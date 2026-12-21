# Liquid Glass on every platform

Basewyse uses Liquid Glass on web and mobile. Ink and white swap places in dark mode. The phone follows the system. The web app also lets people choose a theme per device. The logo is the softened Block b ([design/logo/README.md](../../design/logo/README.md)).

The [monochrome decision](../decisions/2026-12-05-glass-mono-look.md) established the neutral base and ink app icon. The [interaction model](../ux/README.md#2-visual-identity-what-makes-it-basewyse-not-linear) refined the web design with tinted dashboard backgrounds, layered glass and purple for agents. Personal pages and the portal keep a neutral field.

How each platform gets there:

- **Web:** UI SDK behaviour ([ADR 0009](0009-ui-sdk-on-web-own-components-on-the-phone.md)) with our own glass styling in Tailwind and CSS variables, using `backdrop-filter`.
- **iOS:** native SwiftUI through Expo UI, with Apple's `glassEffect`, and Expo Router's native tabs for the floating glass tab bar.
- **Android:** Android has no system Liquid Glass, so we draw it ourselves with blur over the same layout. It does not follow Material 3.

Platform-native designs (shadcn on the web, Material 3 Expressive on Android) were drawn and rejected: one look across all three keeps the brand recognisable. Calm solid, dark-first and warm editorial directions were drawn on 5 December 2026 and also rejected in favour of toned-down glass.

## Consequences

- Android blur is costly on older phones. Test on a low-end device before each release, and fall back to a solid translucent fill where blur is too slow or the system asks for reduced transparency.
- Glass must stay readable: text on glass needs a contrast check against the brightest part of the background behind it. Respect "reduce transparency" and "increase contrast" settings on every platform.
- iOS gets real glass only on iOS 26 and later. Older versions get the solid fallback.
- A white-labelled instance swaps the accent colour and logo, not the glass. Without one, the accent is ink.
