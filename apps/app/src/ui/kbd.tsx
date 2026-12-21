// Keycaps: every tooltip, menu row and command shows its key (docs/ux/README.md principle 6).
import { capsOf, useApple } from "#/lib/keys/index.ts";

/** One cap with literal text: <Kbd>Esc</Kbd>. */
export function Kbd({ children }: { children: string }) {
  return <kbd className="bw-kbd">{children}</kbd>;
}

/**
 * A combo as caps, from the registry's notation: "mod+k" → ⌘K, "g i" → G I, "shift+x" → ⇧X.
 * Several combos are drawn with "or" between them only when `all`; by default the first.
 */
export function Keys({
  combo,
  all = false,
}: {
  combo: string | ReadonlyArray<string>;
  all?: boolean;
}) {
  const apple = useApple();
  const combos = typeof combo === "string" ? [combo] : all ? combo : combo.slice(0, 1);
  return (
    <span className="bw-kbds">
      {combos.map((one, index) => (
        <span key={one} className="bw-kbds">
          {index > 0 && <span className="text-xs text-faint">or</span>}
          {capsOf(one, apple).map((cap, step) => (
            <kbd key={`${cap}-${step}`} className="bw-kbd">
              {cap}
            </kbd>
          ))}
        </span>
      ))}
    </span>
  );
}

/** The combo as plain text for a title attribute: "Search  /". */
export function keyText(combo: string, apple: boolean): string {
  return capsOf(combo, apple).join(" ");
}
