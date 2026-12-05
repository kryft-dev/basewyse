// People are round avatars; agents are a purple rounded-square bot mark with a name that says
// whose agent it is (docs/ux/README.md section 8). Purple is for agents and nothing else.
import { initials } from "#/lib/format.ts";

const TONES = ["a", "b", "c", "d", "e"] as const;

/** A stable tone for a name, so a person keeps their colour everywhere. */
export function toneOf(name: string): (typeof TONES)[number] {
  let hash = 0;
  for (const char of name) {
    hash = (hash * 31 + char.charCodeAt(0)) | 0;
  }
  return TONES[Math.abs(hash) % TONES.length];
}

export type AvatarSize = "sm" | "md" | "lg" | "xl";

/** A person: their initials on a soft round tone. */
export function Avatar({
  name,
  size = "md",
  title = true,
}: {
  name: string;
  size?: AvatarSize;
  /** Show the name on hover and to screen readers. */
  title?: boolean;
}) {
  return (
    <span
      className="bw-av"
      data-tone={toneOf(name)}
      data-size={size === "md" ? undefined : size}
      title={title ? name : undefined}
      role="img"
      aria-label={name}
    >
      {initials(name)}
    </span>
  );
}

/** Several people overlapping, up to `max`, then "+n". */
export function AvatarStack({ names, max = 3 }: { names: ReadonlyArray<string>; max?: number }) {
  const shown = names.slice(0, max);
  const rest = names.length - shown.length;
  return (
    <span className="bw-avs" title={names.join(", ")}>
      {shown.map((name) => (
        <Avatar key={name} name={name} title={false} />
      ))}
      {rest > 0 && (
        <span className="bw-av" data-tone="a" aria-label={`and ${rest} more`}>
          +{rest}
        </span>
      )}
    </span>
  );
}

/** The bot mark alone, 14 px. */
export function AgentMark({ size = 14 }: { size?: number }) {
  return (
    <svg viewBox="0 0 14 14" width={size} height={size} aria-hidden="true">
      <rect x="1" y="2" width="12" height="10" rx="3.4" fill="var(--color-agent)" />
      <circle cx="5" cy="7" r="1.1" fill="#fff" />
      <circle cx="9" cy="7" r="1.1" fill="#fff" />
    </svg>
  );
}

/**
 * An agent: "Hammad's agent", or a workspace agent "Northlight agent · Bookkeeping". `working`
 * gives it the quiet purple pulse while it acts on the object it is shown on.
 */
export function AgentChip({
  name,
  role,
  working = false,
  bare = false,
}: {
  /** "Hammad's agent", "Composer", "Northlight agent". */
  name: string;
  /** For a workspace agent, its job: "Bookkeeping". */
  role?: string;
  working?: boolean;
  /** The mark only, for tight lanes; the name is still spoken. */
  bare?: boolean;
}) {
  const full = role ? `${name} · ${role}` : name;
  return (
    <span
      className="bw-agent"
      data-state={working ? "working" : "idle"}
      data-bare={bare ? true : undefined}
      title={bare ? full : undefined}
      aria-label={bare ? `${full}${working ? ", working" : ""}` : undefined}
    >
      <AgentMark />
      {!bare && (
        <span>
          {name}
          {role && <span className="for"> · {role}</span>}
        </span>
      )}
    </span>
  );
}

/** "Hammad's agent" for a person's name, using their first name. */
export function agentName(ownerName: string): string {
  const first = ownerName.trim().split(/\s+/)[0] ?? ownerName;
  return `${first}'${first.endsWith("s") ? "" : "s"} agent`;
}
