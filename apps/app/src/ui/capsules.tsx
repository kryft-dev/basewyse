// Capsules (docs/ux/README.md section 2): tabs, view switches and filter chips are round glass
// capsules; the selected tab is a raised white capsule inside a clear track.
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useRef } from "react";
import { z } from "zod";

import { useKeys } from "#/lib/keys/index.ts";

import { Keys } from "./kbd.tsx";
import { HrefLink } from "./href-link.tsx";
import { Glyph } from "./icons.tsx";
import { openPicker } from "./menu.tsx";
import type { PickerOption } from "./menu.tsx";

export interface CapsuleItem<V extends string> {
  value: V;
  label: string;
  /** A quiet count after the label: "Open 12". */
  count?: number;
  /** Navigate instead of calling onChange: an app path such as "/finance?tab=ledger". */
  href?: string;
}

/** A capsule track of tabs or view switches. */
export function Capsules<V extends string>({
  items,
  value,
  onChange,
  label,
}: {
  items: ReadonlyArray<CapsuleItem<V>>;
  value: V;
  onChange?: (value: V) => void;
  /** The group's name for screen readers: "View", "Tasks". */
  label: string;
}) {
  return (
    <div className="bw-caps" role="tablist" aria-label={label}>
      {items.map((item) => {
        const on = item.value === value;
        const inner = (
          <>
            {item.label}
            {item.count !== undefined && <span className="n">{item.count}</span>}
          </>
        );
        return item.href ? (
          <HrefLink
            key={item.value}
            href={item.href}
            className="bw-cap"
            role="tab"
            aria-selected={on}
            data-state={on ? "on" : undefined}
          >
            {inner}
          </HrefLink>
        ) : (
          <button
            key={item.value}
            type="button"
            className="bw-cap"
            role="tab"
            aria-selected={on}
            data-state={on ? "on" : undefined}
            onClick={() => onChange?.(item.value)}
          >
            {inner}
          </button>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Filters live in the URL as `?filter=due:this-week,priority:high`.

/** Add to a route's validateSearch so the filter survives: `validateSearch: filterSearch`. */
export const filterSearch = z.object({ filter: z.string().optional() });

export interface Filter {
  field: string;
  value: string;
}

export function parseFilters(raw: string | undefined): Array<Filter> {
  if (!raw) {
    return [];
  }
  return raw
    .split(",")
    .map((part) => {
      const at = part.indexOf(":");
      return at > 0 ? { field: part.slice(0, at), value: part.slice(at + 1) } : null;
    })
    .filter((one): one is Filter => one !== null);
}

export function serializeFilters(filters: ReadonlyArray<Filter>): string | undefined {
  return filters.length ? filters.map((one) => `${one.field}:${one.value}`).join(",") : undefined;
}

/** The URL's filters and setters. The route must accept `filter` (see `filterSearch`). */
export function useUrlFilters() {
  const raw = useSearch({
    strict: false,
    select: (search) =>
      "filter" in search && typeof search.filter === "string" ? search.filter : undefined,
  });
  const navigate = useNavigate();
  const filters = parseFilters(raw);
  const set = (next: ReadonlyArray<Filter>) =>
    void navigate({
      to: ".",
      replace: true,
      search: (prev) => ({ ...prev, filter: serializeFilters(next) }),
    });
  return {
    filters,
    set,
    add: (filter: Filter) => set([...filters.filter((one) => one.field !== filter.field), filter]),
    remove: (field: string) => set(filters.filter((one) => one.field !== field)),
    clear: () => set([]),
  };
}

export interface FilterField {
  id: string;
  /** "Due", "Priority", "Assignee". */
  label: string;
  /** "is" by default: "Due is this week". */
  verb?: string;
  values: ReadonlyArray<{ value: string; label: string; icon?: React.ReactNode }>;
}

/**
 * The capsule sentences under a header ("Due is this week ×") and "+ Filter". Registers F, which
 * opens one typeahead over every field's values: typing "High" or "Sara" makes the filter.
 */
export function FilterChips({ fields }: { fields: ReadonlyArray<FilterField> }) {
  const { filters, add, remove } = useUrlFilters();
  const addRef = useRef<HTMLButtonElement>(null);
  const openAdd = () => {
    if (!addRef.current) {
      return;
    }
    const options: Array<PickerOption<string>> = fields.flatMap((field) =>
      field.values.map((value) => ({
        value: `${field.id}:${value.value}`,
        label: `${field.label} ${field.verb ?? "is"} ${value.label}`,
        icon: value.icon,
        keywords: [value.label],
        group: field.label,
      })),
    );
    openPicker({
      anchor: addRef.current,
      title: "Filter",
      options,
      value: filters.map((one) => `${one.field}:${one.value}`),
      numbered: false,
      onSelect: (picked) => {
        const at = picked.indexOf(":");
        add({ field: picked.slice(0, at), value: picked.slice(at + 1) });
      },
    });
  };
  useKeys([
    {
      id: "filter.add",
      keys: "f",
      title: "Filter",
      group: "View",
      run: openAdd,
      icon: <Glyph name="filter" />,
    },
  ]);
  return (
    <div className="bw-chips" aria-label="Filters">
      {filters.map((filter) => {
        const field = fields.find((one) => one.id === filter.field);
        const value = field?.values.find((one) => one.value === filter.value);
        return (
          <span key={filter.field} className="bw-chip">
            {field?.label ?? filter.field} {field?.verb ?? "is"}{" "}
            <b>{value?.label ?? filter.value}</b>
            <button
              type="button"
              className="x"
              aria-label={`Remove filter ${field?.label ?? filter.field}`}
              onClick={() => remove(filter.field)}
            >
              <Glyph name="x" size={11} />
            </button>
          </span>
        );
      })}
      <button ref={addRef} type="button" className="bw-chip" data-kind="add" onClick={openAdd}>
        <Glyph name="plus" size={12} /> Filter <Keys combo="f" />
      </button>
    </div>
  );
}
