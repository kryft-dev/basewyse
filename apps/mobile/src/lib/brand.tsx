// The workspace's branding (CONTEXT.md, Branding) on the phone. A client member's portal wears
// the workspace's name, logo and accent colour instead of Basewyse's, as the web portal does;
// everyone who does the work sees Basewyse's own. The API already checks the accent keeps ink
// text readable on it (docs/api.md, Branding).
import { createContext, use, useEffect, useState } from "react";
import type { ReactNode } from "react";

import { useSession } from "./session";
import { shadow, usePalette } from "./theme";
import type { Palette } from "./theme";

export interface Brand {
  name: string;
  logo: string | null;
  accentColor: string | null;
}

export interface BrandTheme {
  /** The workspace's branding, for a client member; null for everyone else. */
  brand: Brand | null;
  /** The accent: buttons, badges, the selected tab, spinners. */
  accent: string;
  /** Text and icons on the accent. */
  onAccent: string;
  /** Text in the accent's hue, dark enough to read on light glass. */
  accentText: string;
  /** The glow under accent buttons. */
  accentShadow: string;
  /** The soft light every screen floats on. */
  backgroundImage: string;
}

function rgb(hex: string): [number, number, number] {
  const part = (start: number) => Number.parseInt(hex.slice(start, start + 2), 16);
  return [part(1), part(3), part(5)];
}

/** 45% accent, 55% ink: the web's `color-mix(in srgb, accent 45%, ink)`. */
const mix = (accent: number, ink: number) => Math.round(accent * 0.45 + ink * 0.55);

/** Basewyse's own theme: ink and white, swapping in dark mode. */
function basewyse(colors: Palette, brand: Brand | null = null): BrandTheme {
  return {
    brand,
    accent: colors.accent,
    onAccent: colors.onAccent,
    accentText: colors.ink,
    accentShadow: shadow.accent,
    backgroundImage: colors.backgroundImage,
  };
}

/** The theme for a workspace's branding, as the web portal's `accentStyle` makes it. */
export function brandTheme(brand: Brand | null, colors: Palette): BrandTheme {
  const accent = brand?.accentColor;
  if (!brand || !accent || !/^#[0-9a-f]{6}$/i.test(accent)) {
    return basewyse(colors, brand);
  }
  const [r, g, b] = rgb(accent);
  const [ir, ig, ib] = rgb("#141416");
  return {
    brand,
    accent,
    // The API only accepts accents that keep ink text readable on them.
    onAccent: "#141416",
    accentText:
      colors.scheme === "dark" ? accent : `rgb(${mix(r, ir)},${mix(g, ig)},${mix(b, ib)})`,
    accentShadow: `0px 10px 24px rgba(${r},${g},${b},0.35)`,
    backgroundImage:
      `radial-gradient(40% 50% at 12% 10%, rgba(${r},${g},${b},0.3), transparent 70%), ` +
      colors.backgroundImage,
  };
}

const BrandContext = createContext<BrandTheme | null>(null);

/** The colours to draw with: the workspace's in the portal, Basewyse's everywhere else. */
export function useBrand(): BrandTheme {
  const colors = usePalette();
  return use(BrandContext) ?? basewyse(colors);
}

/** Loads the active workspace's branding for a client member, and keeps Basewyse's otherwise. */
export function BrandProvider({ children }: { children: ReactNode }) {
  const { api, client, workspace } = useSession();
  const [brand, setBrand] = useState<Brand | null>(null);
  const workspaceId = workspace?.id;

  useEffect(() => {
    let current = true;
    if (!api || !client || !workspaceId) {
      // oxlint-disable-next-line react/set-state-in-effect
      setBrand(null);
      return;
    }
    api.workspace.brand().then(
      (loaded) => {
        if (current) {
          setBrand(loaded);
        }
      },
      // Basewyse's own colours are a fine fallback; the portal works without the branding.
      () => {},
    );
    return () => {
      current = false;
    };
  }, [api, client, workspaceId]);

  const colors = usePalette();
  return (
    <BrandContext value={client ? brandTheme(brand, colors) : basewyse(colors)}>
      {children}
    </BrandContext>
  );
}
