// Roles on the web (docs/adr/0014-roles-and-permissions.md): the Settings section that lists the
// workspace's roles and edits a role's permissions, and the role picker People uses to invite and
// to say who holds what. Everyone on the team can read the roles; roles.manage changes them.
import { AREAS, PERMISSIONS } from "@basewyse/db/permissions";
import { Button } from "@ui-sdk/react/button";
import { ORPCError } from "@orpc/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import type { ApiClient } from "@basewyse/api/client";

import { Icon } from "#/components/icons.tsx";
import { client, orpc } from "#/lib/orpc.ts";

export type Role = Awaited<ReturnType<ApiClient["role"]["list"]>>[number];

/** A small rounded label, such as a role a member holds. */
export function Chip({
  children,
  tone = "plain",
}: {
  children: string;
  tone?: "plain" | "accent";
}) {
  return (
    <span
      className={`inline-flex h-6 items-center rounded-full px-2.5 text-xs font-semibold whitespace-nowrap ${
        tone === "accent"
          ? "bg-[rgb(var(--bw-fg-rgb)/0.08)] text-ink"
          : "bg-surface/75 text-ink shadow-[0_1px_4px_rgb(var(--bw-fg-rgb)/0.06)]"
      }`}
    >
      {children}
    </span>
  );
}

/**
 * Picks several roles: each one a rounded toggle, pressed when chosen. Offered only roles of one
 * kind, since a member holds either team roles or client roles.
 */
export function RolePicker({
  roles,
  value,
  onChange,
  labelledBy,
}: {
  roles: ReadonlyArray<Pick<Role, "id" | "name" | "description">>;
  value: ReadonlyArray<string>;
  onChange: (next: Array<string>) => void;
  labelledBy: string;
}) {
  return (
    <div role="group" aria-labelledby={labelledBy} className="flex flex-wrap gap-2">
      {roles.map((one) => {
        const pressed = value.includes(one.id);
        return (
          <button
            key={one.id}
            type="button"
            aria-pressed={pressed}
            title={one.description}
            onClick={() =>
              onChange(pressed ? value.filter((id) => id !== one.id) : [...value, one.id])
            }
            className={`inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-semibold transition-colors focus-visible:shadow-[var(--bw-focus)] focus-visible:outline-none ${
              pressed
                ? "border-transparent bg-ink text-on-ink"
                : "border-[var(--bw-glass-border)] bg-surface/60 text-ink hover:bg-surface/85"
            }`}
          >
            {pressed && <Icon name="check" size={14} />}
            {one.name}
          </button>
        );
      })}
    </div>
  );
}

/** An on/off switch: a fully rounded track and knob, never a square box. */
function Toggle({
  checked,
  disabled,
  onChange,
  labelledBy,
}: {
  checked: boolean;
  disabled: boolean;
  onChange: (next: boolean) => void;
  labelledBy: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-labelledby={labelledBy}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-10 flex-none rounded-full transition-colors focus-visible:shadow-[var(--bw-focus)] focus-visible:outline-none disabled:cursor-default ${
        checked ? "bg-accent" : "bg-[rgb(var(--bw-fg-rgb)/0.16)]"
      } ${disabled ? "opacity-70" : "cursor-pointer"}`}
    >
      <span
        aria-hidden="true"
        className={`absolute top-0.5 size-5 rounded-full bg-surface shadow-[0_1px_3px_rgb(var(--bw-fg-rgb)/0.25)] transition-[left] ${
          checked ? "left-[18px]" : "left-0.5"
        }`}
      />
    </button>
  );
}

/** Settings → Roles: every role, and what it allows, grouped by area. */
export function RolesSection({ canManage }: { canManage: boolean }) {
  const roles = useQuery(orpc.role.list.queryOptions());
  const [open, setOpen] = useState<string | null>(null);
  const list = roles.data ?? [];
  const groups = [
    { label: "Team roles", roles: list.filter((one) => !one.client) },
    { label: "Client roles", roles: list.filter((one) => one.client) },
  ];

  return (
    <section aria-labelledby="roles-heading" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 id="roles-heading" className="m-0 text-[20px] font-bold tracking-[-0.02em]">
            Roles
          </h2>
          <p className="m-0 max-w-[640px] text-[14px] text-muted">
            What each role can do. A member can hold several, and what they can do adds up. Owners
            can do everything.{" "}
            {canManage
              ? "Change a role’s permissions here, and who holds it on the People page."
              : "Only someone allowed to change roles can change them."}
          </p>
        </div>
        <span
          className="text-[13px] text-muted"
          title="Making new roles is part of Basewyse's paid edition"
        >
          New roles come with the paid edition
        </span>
      </div>
      {groups.map((group) => (
        <div key={group.label} className="flex flex-col gap-2">
          <h3 className="m-0 px-1 text-[13px] font-semibold tracking-[0.02em] text-muted uppercase">
            {group.label}
          </h3>
          <ul className="glass glass-card m-0 list-none overflow-hidden p-0">
            {group.roles.map((one, index) => (
              <li key={one.id} className={index === 0 ? "" : "border-t border-line"}>
                <button
                  type="button"
                  aria-expanded={open === one.id}
                  onClick={() => setOpen(open === one.id ? null : one.id)}
                  className="flex w-full cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 rounded-[16px] px-5 py-3.5 text-left text-ink transition-colors hover:bg-surface/45 focus-visible:shadow-[var(--bw-focus)] focus-visible:outline-none"
                >
                  <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="text-[15px] font-semibold">{one.name}</span>
                      {one.changed && <Chip tone="accent">Changed</Chip>}
                    </span>
                    <span className="text-[13px] text-muted">{one.description}</span>
                  </span>
                  <span className="text-[13px] text-muted tabular-nums">
                    {one.memberCount} {one.memberCount === 1 ? "member" : "members"} ·{" "}
                    {one.permissions.length} permissions
                  </span>
                  <span
                    aria-hidden="true"
                    className={`transition-transform ${open === one.id ? "rotate-90" : ""}`}
                  >
                    <Icon name="chevron" size={16} />
                  </span>
                </button>
                {open === one.id && (
                  <RoleEditor key={one.permissions.join(",")} role={one} canManage={canManage} />
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

/** One role's permissions by area, as switches; saved together. */
function RoleEditor({ role, canManage }: { role: Role; canManage: boolean }) {
  const queryClient = useQueryClient();
  const [chosen, setChosen] = useState(() => new Set(role.permissions));
  const [error, setError] = useState<string | null>(null);
  const areas = AREAS.filter((area) => (area.key === "portal") === role.client);
  const dirty =
    chosen.size !== role.permissions.length || role.permissions.some((one) => !chosen.has(one));

  const save = async (reset: boolean) => {
    setError(null);
    try {
      await (reset
        ? client.role.reset({ id: role.id })
        : client.role.update({ id: role.id, permissions: [...chosen] }));
      await queryClient.invalidateQueries();
    } catch (error_) {
      setError(
        error_ instanceof ORPCError && error_.code === "FORBIDDEN"
          ? error_.message
          : "Could not save the role. Try again.",
      );
    }
  };

  return (
    <div className="flex flex-col gap-5 border-t border-line bg-surface/25 px-5 pt-4 pb-5">
      <div className="grid gap-4 lg:grid-cols-2">
        {areas.map((area) => {
          const permissions = PERMISSIONS.filter((one) => one.area === area.key && !one.ownerOnly);
          return (
            <fieldset
              key={area.key}
              className="m-0 flex min-w-0 flex-col gap-1 rounded-[14px] border border-[var(--bw-glass-border)] bg-surface/45 p-3"
            >
              <legend className="sr-only">{area.label}</legend>
              <div className="flex items-center gap-2 px-1 pb-1">
                <span aria-hidden="true" className="text-[14px] font-bold">
                  {area.label}
                </span>
                {"soon" in area && <Chip>Coming</Chip>}
              </div>
              {permissions.map((permission) => {
                const id = `perm-${role.id}-${permission.key}`;
                return (
                  <div
                    key={permission.key}
                    className="flex items-center gap-3 rounded-[12px] px-1 py-1.5"
                  >
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span id={id} className="text-[14px] font-medium">
                        {permission.label}
                      </span>
                      <span className="truncate font-mono text-[11px] text-muted">
                        {permission.key}
                        {permission.reserved && !("soon" in area) ? " · coming" : ""}
                      </span>
                    </span>
                    <Toggle
                      labelledBy={id}
                      checked={chosen.has(permission.key)}
                      disabled={!canManage}
                      onChange={(next) => {
                        const copy = new Set(chosen);
                        if (next) {
                          copy.add(permission.key);
                        } else {
                          copy.delete(permission.key);
                        }
                        setChosen(copy);
                      }}
                    />
                  </div>
                );
              })}
            </fieldset>
          );
        })}
      </div>
      {error && (
        <p role="alert" className="field-error m-0">
          {error}
        </p>
      )}
      {canManage && (
        <div className="flex flex-wrap justify-end gap-2">
          {role.preset && role.changed && (
            <Button className="btn btn-glass" onClick={() => save(true)}>
              Put back as it came
            </Button>
          )}
          {dirty && (
            <Button className="btn btn-glass" onClick={() => setChosen(new Set(role.permissions))}>
              Undo changes
            </Button>
          )}
          <Button
            className="btn btn-accent"
            disabled={!dirty}
            pendingAnnouncement="Saving"
            onClick={() => save(false)}
          >
            <span data-show="pending" className="spinner" aria-hidden="true" />
            Save {role.name}
          </Button>
        </div>
      )}
    </div>
  );
}
