// The workspace's branding (CONTEXT.md, Branding) on the phone. A client member's portal wears
// the workspace's name, logo and accent colour instead of Basewyse's, as the web portal does;
// everyone who does the work sees Basewyse's own. The API already checks the accent keeps ink
// text readable on it (docs/api.md, Branding).
import { createContext, use, useEffect, useState } from "react";
import type { ReactNode } from "react";

import { useSession } from "./session";
import { backgroundImage, colors, shadow } from "./theme";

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

const BASEWYSE: BrandTheme = {
  brand: null,
  accent: colors.accent,
  accentText: colors.accentText,
  accentShadow: shadow.accent,
  backgroundImage,
};

/** The theme for a workspace's branding, as the web portal's `accentStyle` makes it. */
export function brandTheme(brand: Brand | null): BrandTheme {
  const accent = brand?.accentColor;
  if (!brand || !accent || !/^#[0-9a-f]{6}$/i.test(accent)) {
    return { ...BASEWYSE, brand };
  }
  const [r, g, b] = rgb(accent);
  const [ir, ig, ib] = rgb(colors.ink);
  return {
    brand,
    accent,
    accentText: `rgb(${mix(r, ir)},${mix(g, ig)},${mix(b, ib)})`,
    accentShadow: `0px 10px 24px rgba(${r},${g},${b},0.35)`,
    backgroundImage:
      `radial-gradient(40% 50% at 12% 10%, rgba(${r},${g},${b},0.38), transparent 70%), ` +
      `radial-gradient(45% 45% at 92% 18%, rgba(${r},${g},${b},0.22), transparent 70%), ` +
      "radial-gradient(50% 50% at 70% 95%, rgba(120,170,230,0.35), transparent 70%)",
  };
}

const BrandContext = createContext<BrandTheme>(BASEWYSE);

/** The colours to draw with: the workspace's in the portal, Basewyse's everywhere else. */
export function useBrand() {
  return use(BrandContext);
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

  return <BrandContext value={client ? brandTheme(brand) : BASEWYSE}>{children}</BrandContext>;
}
