# Basewyse logo

The mark is a solid square with an arched doorway cut into its base. It is the agency's home base, with the door open: to clients through the portal, and to everyone through open source.

## Files

Everything is in [final/](final/). Use the SVGs wherever you can; the PNGs are for places that cannot take SVG.

| File                                                       | Use                                                                 |
| ---------------------------------------------------------- | ------------------------------------------------------------------- |
| `svg/basewyse-lockup-{ink,white,black}.svg`                | The main logo: symbol and wordmark side by side                     |
| `svg/basewyse-lockup-stacked-{ink,white}.svg`              | Square spaces: social posts, splash screens                         |
| `svg/basewyse-symbol-{ink,white,black,accent}.svg`         | The symbol alone, where space is tight or the name is already shown |
| `svg/basewyse-wordmark-{ink,white,black}.svg`              | The name alone, where the symbol is already shown nearby            |
| `svg/basewyse-by-kryft-{ink,white}.svg`                    | Marketing that names the maker                                      |
| `svg/favicon.svg`, `png/favicon.ico`                       | Browser tabs. The SVG turns white in dark mode.                     |
| `png/app-icon-{180,192,512,1024}.png`                      | Apple touch icon, web app manifest and store listings               |
| `png/android-foreground.png`, `png/android-monochrome.png` | Android adaptive and themed icons, on an `#F2542D` background       |
| `png/splash-icon.png`, `png/splash-icon-dark.png`          | Phone app splash screen, light and dark                             |

The web apps carry copies in `apps/*/public`, and the phone app in `apps/mobile/assets/images`. Regenerate those copies from `final/` rather than editing them.

## Colour

| Name   | Hex       | Use                                                                  |
| ------ | --------- | -------------------------------------------------------------------- |
| Ink    | `#141416` | The logo on light grounds                                            |
| Paper  | `#F6F5F1` | The light ground the logo is designed on                             |
| Accent | `#F2542D` | App icon field. Never the colour of the logo itself on a white page. |
| White  | `#FFFFFF` | The logo on dark grounds                                             |
| Black  | `#000000` | One-colour print, foil and etching                                   |

The logo is always one colour: ink, white or black. The accent appears as the field behind the symbol, never split across parts of it.

## Rules

- **Clear space:** keep the height of the doorway's arch (16 % of the symbol's height) clear on every side.
- **Minimum size:** symbol 16 px on screen or 5 mm in print. Lockup 96 px or 25 mm wide. Below that, use the symbol alone.
- **Don't** stretch, rotate, outline, add shadows or gradients, put anything inside the doorway, change the doorway's shape or retype the wordmark.
- **White-label:** an agency's white-labelled instance shows its own logo. Basewyse appears only as a small "Powered by" credit, and only where the licence requires it.

## Construction

The symbol sits on a 100-unit grid with sharp corners: `M0 0H100V100H66V60A16 16 0 0 0 34 60V100H0Z`. The doorway is 32 units wide, centred, with a half-circle arch whose top is 44 units from the top edge.

The wordmark is Inter Tight SemiBold, lowercase, outlined, with −0.035em tracking and the w–y pair tightened a further 30 units. In the lockup the wordmark is 80 % of the symbol's height, 30 units from it, with its x-height centred on the symbol. Inter Tight is licensed under the SIL Open Font License 1.1, which allows logos built from its outlines.

## Motion

Entry: the square fades in, then the doorway opens as its arch rises from the base (about 400 ms). Exit: the reverse. Not built yet.
