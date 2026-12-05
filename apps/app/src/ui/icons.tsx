// Line glyphs on a 16-unit grid, 1.5 stroke, round caps: the canvas's icon set. Draw new ones the
// same way and add them here, so every glyph in the app comes from one place.
import type { ReactNode } from "react";

const glyphs = {
  inbox: (
    <>
      <path d="M2 9.5 4 3.5h8l2 6v3H2z" />
      <path d="M2 9.5h3.5l1 1.5h3l1-1.5H14" />
    </>
  ),
  myWork: (
    <>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M8 2.5A5.5 5.5 0 0 1 8 13.5Z" fill="currentColor" />
    </>
  ),
  week: (
    <>
      <rect x="2.5" y="3.5" width="11" height="10" rx="2.5" />
      <path d="M2.5 6.5h11M5.5 2v3M10.5 2v3" />
    </>
  ),
  client: (
    <>
      <rect x="2.5" y="4" width="11" height="9.5" rx="2.5" />
      <path d="M6 4V2.8h4V4" />
    </>
  ),
  project: <path d="M3 3.5h4l1.2 1.5H13v7.5H3z" />,
  programme: <path d="M3 4h10M3 8h10M3 12h6" />,
  urgent: (
    <>
      <rect x="2.5" y="2.5" width="11" height="11" rx="3.2" />
      <path d="M8 5.2v3.4M8 10.8v.1" />
    </>
  ),
  clock: (
    <>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M8 5v3l2 1.3" />
    </>
  ),
  chat: <path d="M3 4.5A2 2 0 0 1 5 2.5h6a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H7l-3 2.5v-2.5H5" />,
  star: <path d="M8 2.5l1.7 3.4 3.8.6-2.7 2.6.6 3.7L8 11l-3.4 1.8.6-3.7-2.7-2.6 3.8-.6z" />,
  starFilled: (
    <path
      d="M8 2.5l1.7 3.4 3.8.6-2.7 2.6.6 3.7L8 11l-3.4 1.8.6-3.7-2.7-2.6 3.8-.6z"
      fill="currentColor"
    />
  ),
  search: (
    <>
      <circle cx="7" cy="7" r="4.6" />
      <path d="M10.5 10.5 14 14" />
    </>
  ),
  compose: <path d="M3 13h3l7-7-3-3-7 7z" />,
  plus: <path d="M8 3.5v9M3.5 8h9" />,
  chevronDown: <path d="M4.5 6.5 8 10l3.5-3.5" />,
  chevronRight: <path d="M6.5 4.5 10 8l-3.5 3.5" />,
  chevronUpDown: <path d="M5.5 6 8 3.5 10.5 6M5.5 10 8 12.5 10.5 10" />,
  arrowUp: <path d="M8 13V3.5M4.5 7 8 3.5 11.5 7" />,
  arrowDown: <path d="M8 3v9.5M4.5 9 8 12.5 11.5 9" />,
  check: <path d="M3.5 8.3 6.5 11l6-6.5" />,
  x: <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />,
  more: (
    <>
      <circle cx="3.5" cy="8" r=".6" fill="currentColor" />
      <circle cx="8" cy="8" r=".6" fill="currentColor" />
      <circle cx="12.5" cy="8" r=".6" fill="currentColor" />
    </>
  ),
  document: (
    <>
      <path d="M4 2.5h5l3 3v8H4z" />
      <path d="M9 2.5v3h3M6 9h4M6 11.5h2.5" />
    </>
  ),
  invoice: (
    <>
      <path d="M4 2.5h8v11l-2-1.2-2 1.2-2-1.2-2 1.2z" />
      <path d="M6 6h4M6 8.5h4" />
    </>
  ),
  receivable: <path d="M8 3v9.5M4.5 9 8 12.5 11.5 9" />,
  ledger: (
    <>
      <rect x="2.5" y="2.5" width="11" height="11" rx="2.5" />
      <path d="M2.5 6.5h11M6.5 6.5v7" />
    </>
  ),
  statements: <path d="M3 4h10M5 8h8M7 12h6" />,
  expense: (
    <>
      <rect x="2.5" y="4" width="11" height="8" rx="2" />
      <path d="M2.5 7h11M5 10h2" />
    </>
  ),
  overview: <path d="M3.5 13V8.5M8 13V3.5M12.5 13V6.5" />,
  pipeline: (
    <>
      <rect x="2.5" y="3" width="3" height="10" rx="1.2" />
      <rect x="6.5" y="3" width="3" height="7" rx="1.2" />
      <rect x="10.5" y="3" width="3" height="4.5" rx="1.2" />
    </>
  ),
  lead: (
    <>
      <circle cx="8" cy="5.5" r="2.5" />
      <path d="M3.5 13.5c.8-2.4 2.4-3.5 4.5-3.5s3.7 1.1 4.5 3.5" />
    </>
  ),
  people: (
    <>
      <circle cx="6" cy="6" r="2.2" />
      <path d="M2 13c.6-2 2-3 4-3s3.4 1 4 3" />
      <path d="M10.5 4a2.2 2.2 0 0 1 0 4.2M11.5 10.2c1.2.4 2 1.3 2.5 2.8" />
    </>
  ),
  film: (
    <>
      <rect x="2.5" y="3.5" width="11" height="9" rx="2.2" />
      <path d="M6.5 6.3v3.4L9.5 8z" fill="currentColor" />
    </>
  ),
  review: (
    <>
      <path d="M2 8s2.2-4 6-4 6 4 6 4-2.2 4-6 4-6-4-6-4z" />
      <circle cx="8" cy="8" r="1.8" />
    </>
  ),
  records: (
    <>
      <rect x="2.5" y="3" width="11" height="3.5" rx="1.2" />
      <path d="M3.5 6.5v6.5h9V6.5M6.5 9h3" />
    </>
  ),
  settings: (
    <>
      <path d="M3 5h6M12 5h1M3 11h1M7 11h6" />
      <circle cx="10.5" cy="5" r="1.5" />
      <circle cx="5.5" cy="11" r="1.5" />
    </>
  ),
  sun: (
    <>
      <circle cx="8" cy="8" r="2.6" />
      <path d="M8 1.8v1.4M8 12.8v1.4M1.8 8h1.4M12.8 8h1.4M3.6 3.6l1 1M11.4 11.4l1 1M3.6 12.4l1-1M11.4 4.6l1-1" />
    </>
  ),
  moon: <path d="M12.8 9.6A5 5 0 0 1 6.4 3.2a5 5 0 1 0 6.4 6.4z" />,
  system: (
    <>
      <rect x="2" y="3" width="12" height="8.5" rx="2" />
      <path d="M6 13.5h4" />
    </>
  ),
  signOut: <path d="M9.5 3H12.5v10H9.5M6.5 5.5 4 8l2.5 2.5M4 8h6.5" />,
  keyboard: (
    <>
      <rect x="1.8" y="4" width="12.4" height="8" rx="2" />
      <path d="M4.5 6.6h.1M7 6.6h.1M9.5 6.6h.1M12 6.6h.1M5.5 9.4h5" />
    </>
  ),
  sidebar: (
    <>
      <rect x="2" y="3" width="12" height="10" rx="2.5" />
      <path d="M6 3v10" />
    </>
  ),
  filter: <path d="M3 4h10M5 8h6M7 12h2" />,
  link: (
    <path d="M7 9a2.5 2.5 0 0 0 3.5 0l2-2A2.5 2.5 0 0 0 9 3.5l-.7.7M9 7a2.5 2.5 0 0 0-3.5 0l-2 2A2.5 2.5 0 0 0 7 12.5l.7-.7" />
  ),
  bolt: <path d="M9 2 4 9h3.5L7 14l5-7H8.5z" />,
  undo: <path d="M5.5 4 3 6.5 5.5 9M3 6.5h6.5a3.5 3.5 0 0 1 0 7H7" />,
  task: <rect x="3" y="3" width="10" height="10" rx="3.2" />,
  deal: (
    <>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M9.8 6.2c-.3-.6-1-1-1.8-1-1 0-1.8.6-1.8 1.4 0 1.9 3.7.9 3.7 2.8 0 .8-.8 1.4-1.9 1.4-.9 0-1.6-.4-1.9-1M8 4.2v7.6" />
    </>
  ),
  money: (
    <>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M9.8 6.2c-.3-.6-1-1-1.8-1-1 0-1.8.6-1.8 1.4 0 1.9 3.7.9 3.7 2.8 0 .8-.8 1.4-1.9 1.4-.9 0-1.6-.4-1.9-1M8 4.2v7.6" />
    </>
  ),
  bot: (
    <>
      <rect x="2.5" y="4" width="11" height="9" rx="3" />
      <path d="M8 4V2.5M6 8.5v.1M10 8.5v.1" />
    </>
  ),
} satisfies Record<string, ReactNode>;

export type GlyphName = keyof typeof glyphs;

const isGlyphName = (name: string): name is GlyphName => Object.hasOwn(glyphs, name);

/** Every glyph's name, for the UI gallery. */
export const GLYPH_NAMES: ReadonlyArray<GlyphName> = Object.keys(glyphs).filter(isGlyphName);

/** One glyph, 15 px by default, in the current text colour. */
export function Glyph({
  name,
  size = 15,
  className = "",
  title,
}: {
  name: GlyphName;
  size?: number;
  className?: string;
  /** Spoken name; without it the glyph is decoration. */
  title?: string;
}) {
  return (
    <svg
      viewBox="0 0 16 16"
      width={size}
      height={size}
      className={`bw-ico ${className}`}
      style={size === 15 ? undefined : { width: size, height: size }}
      aria-hidden={title ? undefined : true}
      role={title ? "img" : undefined}
      aria-label={title}
    >
      {glyphs[name]}
    </svg>
  );
}
