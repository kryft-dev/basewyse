# Basewyse logo

The mark is a heavy lowercase "b" with soft corners. Its flat bottom is the base the agency's work stands on. In the main logo the symbol is the first letter of the name, so it reads "basewyse".

## Files

Everything is in [final/](final/). Use the SVGs wherever you can; the PNGs are for places that cannot take SVG.

| File                                                       | Use                                                                 |
| ---------------------------------------------------------- | ------------------------------------------------------------------- |
| `svg/basewyse-lockup-{ink,white,black}.svg`                | The main logo: the symbol as the first letter of the name           |
| `svg/basewyse-lockup-stacked-{ink,white}.svg`              | Square spaces: social posts, splash screens                         |
| `svg/basewyse-symbol-{ink,white,black,accent}.svg`         | The symbol alone, where space is tight or the name is already shown |
| `svg/basewyse-wordmark-{ink,white,black}.svg`              | The name alone, where the symbol is already shown nearby            |
| `svg/basewyse-by-kryft-{ink,white}.svg`                    | Marketing that names the maker                                      |
| `svg/favicon.svg`, `png/favicon.ico`                       | Browser tabs. The SVG turns white in dark mode.                     |
| `png/app-icon-{180,192,512,1024}.png`                      | Apple touch icon, web app manifest and store listings               |
| `png/android-foreground.png`, `png/android-monochrome.png` | Android adaptive and themed icons, on an ink `#141416` background   |
| `png/splash-icon.png`, `png/splash-icon-dark.png`          | Phone app splash screen, light and dark                             |

The web apps carry copies in `apps/*/public`, and the phone app in `apps/mobile/assets/images`. Regenerate those copies from `final/` rather than editing them.

## Colour

| Name   | Hex       | Use                                                                                         |
| ------ | --------- | ------------------------------------------------------------------------------------------- |
| Ink    | `#141416` | The logo on light grounds                                                                   |
| Paper  | `#F6F5F1` | The light ground the logo is designed on                                                    |
| Accent | `#F2542D` | Retired from the app and its icon on 2026-12-05. Still on the marketing site until decided. |
| White  | `#FFFFFF` | The logo on dark grounds                                                                    |
| Black  | `#000000` | One-colour print, foil and etching                                                          |

The logo is always one colour: ink, white or black. The app icon is a white symbol on an ink field, in light and dark ([the decision](../../docs/decisions/2026-12-05-glass-mono-look.md)). A field is always one flat colour behind the whole symbol, never split across parts of it.

## Rules

- **Clear space:** keep the width of the stem (30 % of the symbol's height) clear on every side.
- **Minimum size:** symbol 16 px on screen or 5 mm in print. Lockup 96 px or 25 mm wide. Below that, use the symbol alone.
- **Don't** stretch, rotate, outline, add shadows or gradients, fill the counter (the hole in the bowl), set the symbol next to a full "basewyse" so it reads "b basewyse", or retype the wordmark.
- **White-label:** an agency's white-labelled instance shows its own logo. Basewyse appears only as a small "Powered by" credit, and only where the licence requires it.

## Construction

The symbol sits on a 100-unit grid. The stem is 30 units wide and runs the full height. The bowl is 62 units high, from 38 to 100, and its right side is a half circle. Its counter is a 22-unit stadium. The stem's corners and the bottom-left corner have a 10-unit radius, the inner corner where stem meets bowl an 8-unit fillet, and the counter's left corners 4 units. Path, filled even-odd:

`M0 10A10 10 0 0 1 10 0H20A10 10 0 0 1 30 10V30A8 8 0 0 0 38 38H69A31 31 0 0 1 69 100H10A10 10 0 0 1 0 90ZM34 58H66A11 11 0 0 1 66 80H34A4 4 0 0 1 30 76V62A4 4 0 0 1 34 58Z`

The wordmark is Geist Bold, lowercase, outlined, with −0.04em tracking. In the main lockup the symbol replaces the "b": the bowl's height matches the x-height, the shared baseline is the symbol's flat bottom, and the "a" sits 9 units from the bowl. Geist is © Vercel and licensed under the SIL Open Font License 1.1, which allows logos built from its outlines.

## Motion

Entry: the stem rises from the base, then the bowl rolls out to the right (about 400 ms). Exit: the reverse. Not built yet.
