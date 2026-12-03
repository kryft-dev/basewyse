import { Platform } from "react-native";

/** Design tokens shared by every screen. Liquid Glass (docs/adr/0013-liquid-glass-on-every-platform.md). */
export const colors = {
  ink: "#141416",
  paper: "#F6F5F1",
  accent: "#F2542D",
  /** Accent text on light glass, dark enough to read (money owed, errors). */
  accentText: "#C2361A",
  muted: "rgba(20,20,22,0.58)",
  hairline: "rgba(20,20,22,0.10)",
  ground: "#EEEEF1",
  glassFill: "rgba(255,255,255,0.52)",
  /** Fill where there is no blur behind the glass: Android below 12, or reduced transparency. */
  glassSolid: "rgba(255,255,255,0.78)",
  glassOpaque: "#FBFBFC",
  glassBorder: "rgba(255,255,255,0.75)",
  selected: "rgba(255,255,255,0.85)",
} as const;

/** The soft orange and blue light behind everything, from the approved mockups. */
export const backgroundImage =
  "radial-gradient(40% 50% at 12% 10%, rgba(242,84,45,0.38), transparent 70%), " +
  "radial-gradient(45% 45% at 92% 18%, rgba(255,177,120,0.45), transparent 70%), " +
  "radial-gradient(50% 50% at 70% 95%, rgba(120,170,230,0.35), transparent 70%)";

export const radius = { pill: 999, panel: 28, card: 26, control: 22, chip: 16 } as const;

export const shadow = {
  glass: "0px 10px 30px rgba(20,20,22,0.10)",
  accent: "0px 10px 24px rgba(242,84,45,0.35)",
  chip: "0px 2px 8px rgba(20,20,22,0.10)",
} as const;

export const font = {
  title: { fontSize: 34, fontWeight: "700", letterSpacing: Platform.OS === "ios" ? 0.3 : -0.3 },
  body: { fontSize: 15 },
  small: { fontSize: 14 },
} as const;
