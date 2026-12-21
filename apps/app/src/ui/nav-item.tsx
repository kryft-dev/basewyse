// A sidebar row: glyph, label, a quiet count. The active one is a raised glass capsule.
import { HrefLink } from "./href-link.tsx";
import { Glyph } from "./icons.tsx";
import type { GlyphName } from "./icons.tsx";

export function NavItem({
  href,
  label,
  icon,
  count,
  strong = false,
  active = false,
  title,
  onClick,
}: {
  href: string;
  label: string;
  icon: GlyphName;
  /** A quiet number on the right. */
  count?: number;
  /** Bold count: only the Inbox, only for items that need you. */
  strong?: boolean;
  active?: boolean;
  /** A tooltip, such as the page's key: "Inbox  G I". */
  title?: string;
  onClick?: () => void;
}) {
  return (
    <HrefLink
      href={href}
      className="bw-nav"
      data-state={active ? "active" : "idle"}
      aria-current={active ? "page" : undefined}
      title={title}
      onClick={onClick}
    >
      <span className="ic">
        <Glyph name={icon} />
      </span>
      <span className="l">{label}</span>
      {count !== undefined && count > 0 && (
        <span className="c" data-strong={strong ? true : undefined}>
          {count}
        </span>
      )}
    </HrefLink>
  );
}
