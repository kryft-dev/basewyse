# Glass and monochrome, decided 2026-12-05

After using version 2, Hammad found the interface looked generic. Four directions were drawn as clickable HTML prototypes, each with six colours: calm and solid, toned-down glass, dark-first, and warm editorial ([design/prototypes/2026-12-ui-directions](../../design/prototypes/2026-12-ui-directions/index.html)). He chose toned-down glass in monochrome. A second round of mock-ups showed it across the new dashboards navigation, the Inbox with an agent's approval request, a client page, finance, the sales board, chat, the phone and the app icon, in light and dark ([design/prototypes/2026-12-glass-mono](../../design/prototypes/2026-12-glass-mono/index.html)). He approved them.

## The look

- **Liquid Glass stays, toned down.** The sidebar, top bars, tab bars, popovers and sheets are glass. Cards are almost solid, so lists, tables and numbers stay easy to read.
- **The background is neutral:** soft grey light in light mode and near-black in dark mode, with no orange or blue glow behind the glass.
- **Monochrome.** Ink `#141416` and white do the work of the old orange: the main button is ink with white text in light mode, and white with ink text in dark mode. The same swap applies to badges, selection and the current item.
- **Colour appears only as status:** green for done, paid or on track; amber for waiting or needing approval; red for overdue or failed.
- **Smaller corners, still no sharp ones:** about 20 px for cards, 12 px for controls, and round pills for chips, tabs and the phone's tab bar.
- **Denser:** body text at 14 px and rows about 42 px tall, so more fits on a screen.
- **Geist throughout**, with Geist Mono for amounts in ledger tables.
- **Light and dark mode** follow the system setting on the web and on the phone. This replaces the phone's light-only decision (overnight build, decision 17).
- **Agents look different from people:** a person has a round avatar, and an agent has a chip with a rounded-square bot mark and whose agent it is.

## The logo and app icon

- **The app icon is a white b on an ink field**, in light and dark. This replaces the orange field.
- The logo itself is unchanged: one colour, in ink, white or black.

## Not changed

- ADR 0013's platform approach (UI SDK styling on web, SwiftUI glass on iOS, drawn blur on Android) and its accessibility rules (reduced transparency, increased contrast).
- A white-labelled instance can still set its own accent colour and logo. The default Basewyse accent is ink.

## Build order

1. Record this decision, and amend ADR 0013 and the logo rules.
2. New design tokens with light and dark modes on web and phone, the orange removed, and the new app icon. This waits for the UX review that is running in parallel, so its findings are folded in.
3. The dashboards shell from [the dashboards decision](2026-12-05-dashboards-clients-and-agents.md), with the preset dashboards fixed in code and no editing yet. The dashboards backend is planned separately.

## Open points

- The marketing site (`apps/site`) still uses orange. Whether it follows is still to decide.
