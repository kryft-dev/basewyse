// The workspace's accent colour as CSS variables, for the portal (a small white-label hook in the
// core; ADR 0004). The API already checks the accent leaves ink text readable on it.
import type { CSSProperties } from "react";

function channels(hex: string) {
  return [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16));
}

/** CSS custom properties, which React passes through as they are. */
type ThemeVariables = CSSProperties & Record<`--bw-${string}`, string>;

/** Overrides of the theme's accent variables, or none for Basewyse's own accent. */
export function accentStyle(accent: string | null | undefined): ThemeVariables {
  if (!accent || !/^#[0-9a-f]{6}$/i.test(accent)) {
    return {};
  }
  const [r, g, b] = channels(accent);
  return {
    "--bw-accent": accent,
    // The API only accepts accents that keep ink text readable on them, in light and dark mode.
    "--bw-on-accent": "#141416",
    "--bw-accent-glow": `rgb(${r} ${g} ${b} / 0.32)`,
    // Text in the accent's hue, dark enough to read on white.
    "--bw-accent-ink": `color-mix(in srgb, ${accent} 45%, #141416)`,
  };
}
