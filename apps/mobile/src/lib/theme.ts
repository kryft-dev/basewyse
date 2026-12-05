import { Platform, useColorScheme } from "react-native";

/**
 * Design tokens shared by every screen: Liquid Glass, toned down and monochrome
 * (docs/adr/0013-liquid-glass-on-every-platform.md, docs/decisions/2026-12-05-glass-mono-look.md).
 * Ink and white do the work of an accent and swap places in dark mode; colour is only for status.
 * Screens read the palette for the system's light or dark mode through `usePalette` and `themed`.
 */
export interface Palette {
  scheme: "light" | "dark";
  /** Text, icons and every ink-tinted fill. */
  ink: string;
  /** Text and icons on an ink fill. */
  onInk: string;
  paper: string;
  /** The main action, badges and the current item: ink unless a portal's brand sets its own. */
  accent: string;
  onAccent: string;
  muted: string;
  hairline: string;
  ground: string;
  glassFill: string;
  /** Fill where there is no blur behind the glass: Android below 12, or reduced transparency. */
  glassSolid: string;
  glassOpaque: string;
  glassBorder: string;
  /** The selected chip, segment or tab. */
  selected: string;
  /** Status, the only colour: done or paid, waiting or needing approval, overdue or failed. */
  good: string;
  goodDot: string;
  wait: string;
  bad: string;
  /** The foreground at an opacity, for tinted fills and lines. */
  fg: (alpha: number) => string;
  /** The raised colour (white in light mode) at an opacity, for highlights. */
  hi: (alpha: number) => string;
  goodTint: (alpha: number) => string;
  waitTint: (alpha: number) => string;
  badTint: (alpha: number) => string;
  /** The neutral light every screen floats on. */
  backgroundImage: string;
}

const rgba = (rgb: string) => (alpha: number) => `rgba(${rgb},${alpha})`;
const tints = {
  goodTint: rgba("43,163,107"),
  waitTint: rgba("232,170,20"),
  badTint: rgba("229,72,77"),
  goodDot: "rgb(43,163,107)",
};

export const light: Palette = {
  scheme: "light",
  ink: "#141416",
  onInk: "#FFFFFF",
  paper: "#F6F5F1",
  accent: "#141416",
  onAccent: "#FFFFFF",
  muted: "rgba(20,20,22,0.6)",
  hairline: "rgba(20,20,22,0.10)",
  ground: "#E9EAEE",
  glassFill: "rgba(255,255,255,0.5)",
  glassSolid: "rgba(255,255,255,0.8)",
  glassOpaque: "#FBFBFC",
  glassBorder: "rgba(255,255,255,0.85)",
  selected: "#FFFFFF",
  good: "#1D7A4E",
  wait: "#7A5600",
  bad: "#B42318",
  fg: rgba("20,20,22"),
  hi: rgba("255,255,255"),
  ...tints,
  backgroundImage:
    "radial-gradient(45% 55% at 6% 0%, rgba(255,255,255,0.95), transparent 70%), " +
    "radial-gradient(40% 50% at 100% 25%, rgba(176,184,200,0.55), transparent 70%), " +
    "radial-gradient(55% 50% at 55% 110%, rgba(205,208,216,0.9), transparent 70%)",
};

export const dark: Palette = {
  scheme: "dark",
  ink: "#EEEEF0",
  onInk: "#141416",
  paper: "#141416",
  accent: "#F4F4F5",
  onAccent: "#141416",
  muted: "rgba(238,238,240,0.62)",
  hairline: "rgba(238,238,240,0.12)",
  ground: "#0E0E11",
  glassFill: "rgba(255,255,255,0.06)",
  glassSolid: "rgba(34,34,40,0.9)",
  glassOpaque: "#1C1C21",
  glassBorder: "rgba(255,255,255,0.1)",
  selected: "rgba(255,255,255,0.14)",
  good: "#4CC38A",
  wait: "#E8B54D",
  bad: "#F07A6E",
  fg: rgba("238,238,240"),
  hi: rgba("46,46,54"),
  ...tints,
  backgroundImage:
    "radial-gradient(45% 55% at 6% 0%, rgba(120,124,140,0.22), transparent 70%), " +
    "radial-gradient(40% 50% at 100% 30%, rgba(90,96,120,0.2), transparent 70%), " +
    "radial-gradient(55% 50% at 55% 110%, rgba(60,62,74,0.35), transparent 70%)",
};

/** The palette for the system's light or dark mode. */
export function usePalette(): Palette {
  return useColorScheme() === "dark" ? dark : light;
}

/**
 * Turns a style sheet built from a palette into a hook, made once per mode:
 * `const useStyles = themed((colors) => StyleSheet.create({ ... }))`, then `useStyles()`.
 */
export function themed<T>(make: (colors: Palette) => T): () => T {
  const made = new Map<Palette["scheme"], T>();
  return function useThemed() {
    const colors = usePalette();
    let sheet = made.get(colors.scheme);
    if (sheet === undefined) {
      sheet = make(colors);
      made.set(colors.scheme, sheet);
    }
    return sheet;
  };
}

export const radius = { pill: 999, panel: 24, card: 20, control: 16, chip: 14 } as const;

export const shadow = {
  glass: "0px 8px 26px rgba(20,20,22,0.08)",
  accent: "0px 6px 16px rgba(20,20,22,0.18)",
  chip: "0px 2px 8px rgba(20,20,22,0.10)",
} as const;

export const font = {
  title: { fontSize: 34, fontWeight: "700", letterSpacing: Platform.OS === "ios" ? 0.3 : -0.3 },
  body: { fontSize: 15 },
  small: { fontSize: 14 },
} as const;
