// `?`: every shortcut the page offers right now, searchable, built from the key registry.
import { useEffect, useMemo, useRef, useState } from "react";

import { shortcutsSheet } from "#/lib/command.ts";
import { allBindings, combosOf } from "#/lib/keys/index.ts";
import type { KeyBinding } from "#/lib/keys/index.ts";
import { match } from "#/lib/match.ts";
import { Scrim } from "#/ui/floating.tsx";
import { Glyph } from "#/ui/icons.tsx";
import { Keys } from "#/ui/kbd.tsx";

const ORDER = ["General", "Navigation", "List", "Peek", "View", "Create"];

export function ShortcutsSheet() {
  const open = shortcutsSheet.use();
  if (!open) {
    return null;
  }
  return (
    <Scrim onClose={() => shortcutsSheet.set(false)} label="Keyboard shortcuts">
      <Sheet />
    </Scrim>
  );
}

function Sheet() {
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const [bindings] = useState<Array<KeyBinding>>(() =>
    allBindings().filter((binding) => combosOf(binding).length > 0),
  );
  useEffect(() => input.current?.focus(), []);

  const groups = useMemo(() => {
    const found = bindings.filter((binding) =>
      match(query, binding.title, [
        ...(binding.keywords ?? []),
        binding.group ?? "",
        ...combosOf(binding),
      ]),
    );
    const byGroup = new Map<string, Array<KeyBinding>>();
    for (const binding of found) {
      const group = binding.group ?? "This page";
      byGroup.set(group, [...(byGroup.get(group) ?? []), binding]);
    }
    const rank = (group: string) => {
      const at = ORDER.indexOf(group);
      return at < 0 ? -1 : at;
    };
    return [...byGroup.entries()].sort((a, b) => rank(a[0]) - rank(b[0]));
  }, [bindings, query]);

  return (
    <div className="bw-shortcuts bw-float">
      <div className="bw-cmdk-input">
        <Glyph name="keyboard" size={16} className="text-faint" />
        <input
          ref={input}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search shortcuts…"
          aria-label="Search shortcuts"
        />
      </div>
      <div className="bw-cmdk-list">
        {groups.length === 0 && <div className="bw-menu-label">No shortcut matches “{query}”.</div>}
        {groups.map(([group, list]) => (
          <section key={group} aria-label={group}>
            <div className="bw-menu-label">{group}</div>
            {list.map((binding) => (
              <div key={binding.id} className="bw-shortcut">
                <span className="l">{binding.title}</span>
                <Keys combo={combosOf(binding)} all />
              </div>
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}
