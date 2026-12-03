# UI SDK on the web, own components on the phone

Web components are built on Vercel's UI SDK (`@ui-sdk/react`), a library of unstyled behaviour: keyboard, focus, popups, selection and accessibility. Basewyse is a complete redesign, so nothing arrives pre-styled; the look is ours, styled with Tailwind and CSS variables. CSS variables also let a white-labelled instance swap its brand colour at runtime. UI SDK has no React Native support, so the phone app builds its own components from the same design tokens. The look on every platform is Liquid Glass ([ADR 0013](0013-liquid-glass-on-every-platform.md)).

## Consequences

- UI SDK is in beta, so its APIs may change. Upgrade with it rather than pinning old versions.
- Components are written against UI SDK's own APIs, so leaving it means rewriting the component layer.
