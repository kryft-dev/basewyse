import { ProgrammeAccessField, useProgrammes } from "#/components/work/programmes.tsx";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@ui-sdk/react/menu";
import { Button } from "@ui-sdk/react/button";
import { ORPCError } from "@orpc/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { useState } from "react";

import type { ApiClient } from "@basewyse/api/client";

import { LiveBadge } from "#/components/app-shell.tsx";
import { formatDay } from "#/components/deals.tsx";
import { Icon } from "#/components/icons.tsx";
import { SubmitButton } from "#/components/submit-button.tsx";
import { Chip, RolePicker } from "#/components/roles.tsx";
import type { Role } from "#/components/roles.tsx";
import { client, orpc } from "#/lib/orpc.ts";
import { can, canAny } from "#/lib/session.ts";

type Invitation = Awaited<ReturnType<ApiClient["invitation"]["list"]>>[number];
type Member = Awaited<ReturnType<ApiClient["member"]["people"]>>[number];
type Kind = "team" | "client";

const INVITES = ["people.invite.staff", "people.invite.client"] as const;

export const Route = createFileRoute("/_app/people")({
  beforeLoad: ({ context }) => {
    // people.view sees everyone with their email and roles; the invite permissions bring people in.
    if (!canAny(context.me, ["people.view", ...INVITES])) {
      throw redirect({ to: "/inbox" });
    }
  },
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.ensureQueryData(orpc.role.list.queryOptions()),
      can(context.me, "people.view")
        ? context.queryClient.ensureQueryData(orpc.member.people.queryOptions())
        : null,
      canAny(context.me, INVITES)
        ? context.queryClient.ensureQueryData(orpc.invitation.list.queryOptions())
        : null,
    ]),
  head: () => ({ meta: [{ title: "People · Basewyse" }] }),
  component: PeoplePage,
});

/** "CEO, CFO", "Client contributor · Oro Coffee". */
function roleLabel(roles: ReadonlyArray<{ name: string }>, company: { name: string } | null) {
  const words = roles.map((one) => one.name).join(", ") || "No roles";
  return company ? `${words} · ${company.name}` : words;
}

function PeoplePage() {
  const { me } = Route.useRouteContext();
  const seesPeople = can(me, "people.view");
  const mayInvite = canAny(me, INVITES);
  const people = useQuery({ ...orpc.member.people.queryOptions(), enabled: seesPeople });
  const invites = useQuery({ ...orpc.invitation.list.queryOptions(), enabled: mayInvite });
  const [prefill, setPrefill] = useState<{ email: string; key: number } | null>(null);
  const members = people.data ?? [];
  const current = members.filter((one) => !one.removedAt);
  const removed = members.filter((one) => one.removedAt);

  return (
    <>
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="m-0 text-[34px] font-bold tracking-[-0.03em]">People</h1>
        {seesPeople && (
          <span className="glass ml-2 inline-flex h-10 items-center rounded-[20px] px-4 text-sm font-semibold">
            {current.length} {current.length === 1 ? "member" : "members"}
          </span>
        )}
        <LiveBadge />
      </header>

      {mayInvite && <InviteForm key={prefill?.key ?? 0} initialEmail={prefill?.email ?? ""} />}

      {(invites.data ?? []).length > 0 && (
        <section aria-labelledby="invites-heading" className="flex flex-col gap-3">
          <h2 id="invites-heading" className="m-0 text-[20px] font-bold tracking-[-0.02em]">
            Invites
          </h2>
          <ul className="glass glass-card m-0 list-none overflow-hidden p-0">
            {(invites.data ?? []).map((invite, index) => (
              <InviteRow key={invite.id} invite={invite} first={index === 0} />
            ))}
          </ul>
        </section>
      )}

      <section
        aria-labelledby="members-heading"
        className="flex flex-col gap-3"
        hidden={!seesPeople}
      >
        <h2 id="members-heading" className="m-0 text-[20px] font-bold tracking-[-0.02em]">
          Members
        </h2>
        <ul className="glass glass-card m-0 list-none overflow-hidden p-0">
          {current.map((member, index) => (
            <MemberRow key={member.id} member={member} first={index === 0} />
          ))}
        </ul>
      </section>

      {removed.length > 0 && (
        <section aria-labelledby="removed-heading" className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 id="removed-heading" className="m-0 text-[20px] font-bold tracking-[-0.02em]">
              Removed
            </h2>
            <p className="m-0 text-[14px] text-muted">
              Invite them again to bring them back. Everything they did keeps their name.
            </p>
          </div>
          <ul className="glass glass-card m-0 list-none overflow-hidden p-0">
            {removed.map((member, index) => (
              <MemberRow
                key={member.id}
                member={member}
                first={index === 0}
                onInviteAgain={() => {
                  setPrefill({ email: member.email, key: Date.now() });
                  window.scrollTo({ top: 0, behavior: "smooth" });
                }}
              />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function Avatar({ name }: { name: string }) {
  return (
    <span
      aria-hidden="true"
      className="grid size-10 flex-none place-items-center rounded-full bg-white/85 text-sm font-semibold shadow-[0_2px_8px_rgb(20_20_22/0.08)]"
    >
      {name.trim().charAt(0).toUpperCase()}
    </span>
  );
}

function MemberRow({
  member,
  first,
  onInviteAgain,
}: {
  member: Member;
  first: boolean;
  onInviteAgain?: () => void;
}) {
  const queryClient = useQueryClient();
  const { me } = Route.useRouteContext();
  const membershipId = me.membership?.id;
  const [confirming, setConfirming] = useState(false);
  const [editing, setEditing] = useState(false);
  const mayRemove = can(me, "people.remove") && (!member.owner || me.membership?.owner === true);
  return (
    <li className={`flex flex-col gap-3 px-5 py-3.5 ${first ? "" : "border-t border-line"}`}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Avatar name={member.name} />
        <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
          <span className="truncate text-[15px] font-semibold">{member.name}</span>
          <span className="truncate text-[13px] text-muted">{member.email}</span>
        </span>
        <span className="flex flex-wrap items-center gap-1.5" aria-label="Roles">
          {member.owner && <Chip tone="accent">Owner</Chip>}
          {member.roles.map((one) => (
            <Chip key={one.id}>{one.name}</Chip>
          ))}
          {member.roles.length === 0 && !member.owner && (
            <span className="text-[13px] text-muted">No roles</span>
          )}
          {member.company && (
            <span className="text-[13px] text-muted">· {member.company.name}</span>
          )}
        </span>
        {!onInviteAgain && can(me, "roles.manage") && !editing && (
          <Button className="btn btn-glass btn-small" onClick={() => setEditing(true)}>
            Roles
          </Button>
        )}
        {onInviteAgain ? (
          <Button className="btn btn-glass btn-small" onClick={onInviteAgain}>
            Invite again
          </Button>
        ) : (
          mayRemove &&
          member.id !== membershipId &&
          (confirming ? (
            <span className="flex gap-2">
              <Button className="btn btn-glass btn-small" onClick={() => setConfirming(false)}>
                Keep
              </Button>
              <Button
                className="btn btn-ink btn-small"
                onClick={async () => {
                  await client.member.remove({ id: member.id });
                  await queryClient.invalidateQueries();
                }}
              >
                Remove {member.name.split(" ")[0]}
              </Button>
            </span>
          ) : (
            <Button className="btn btn-glass btn-small" onClick={() => setConfirming(true)}>
              Remove
            </Button>
          ))
        )}
      </div>
      {editing && <MemberRoles member={member} onDone={() => setEditing(false)} />}
    </li>
  );
}

/** Says which roles a member holds: roles of their kind, several at once. Needs roles.manage. */
function MemberRoles({ member, onDone }: { member: Member; onDone: () => void }) {
  const queryClient = useQueryClient();
  const roles = useQuery(orpc.role.list.queryOptions());
  const [chosen, setChosen] = useState(() => member.roles.map((one) => one.id));
  const [error, setError] = useState<string | null>(null);
  const offered = (roles.data ?? []).filter((one) => one.client === member.client);
  const label = `roles-of-${member.id}`;
  return (
    <div className="flex flex-col gap-3 rounded-[22px] border border-[var(--bw-glass-border)] bg-white/45 p-4">
      <span id={label} className="text-[13px] font-semibold">
        {member.client ? "Client roles" : "Roles"} for {member.name}
      </span>
      <RolePicker roles={offered} value={chosen} onChange={setChosen} labelledBy={label} />
      {error && (
        <p role="alert" className="field-error m-0">
          {error}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button className="btn btn-glass btn-small" onClick={onDone}>
          Cancel
        </Button>
        <Button
          className="btn btn-accent btn-small"
          pendingAnnouncement="Saving"
          onClick={async () => {
            setError(null);
            try {
              await client.member.setRoles({ id: member.id, roleIds: chosen });
              await queryClient.invalidateQueries();
              onDone();
            } catch (error_) {
              setError(error_ instanceof ORPCError ? error_.message : "Could not save. Try again.");
            }
          }}
        >
          <span data-show="pending" className="spinner" aria-hidden="true" />
          Save roles
        </Button>
      </div>
    </div>
  );
}

function InviteRow({ invite, first }: { invite: Invitation; first: boolean }) {
  const queryClient = useQueryClient();
  const [note, setNote] = useState<string | null>(null);
  const act = async (what: "resend" | "cancel") => {
    setNote(null);
    try {
      await (what === "resend"
        ? client.invitation.resend({ id: invite.id })
        : client.invitation.cancel({ id: invite.id }));
      if (what === "resend") {
        setNote("Sent again");
      }
      await queryClient.invalidateQueries({ queryKey: orpc.invitation.key() });
    } catch {
      setNote("Could not do that. Try again.");
    }
  };
  return (
    <li
      className={`flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5 ${first ? "" : "border-t border-line"}`}
    >
      <span className="grid size-10 flex-none place-items-center rounded-full bg-[rgb(255_255_255/0.6)]">
        <Icon name="mail" size={16} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
        <span className="truncate text-[15px] font-semibold">{invite.email}</span>
        <span className="truncate text-[13px] text-muted" suppressHydrationWarning>
          {roleLabel(invite.roles, invite.company)}
          {invite.company &&
            (invite.programmeIds === null
              ? " · whole company"
              : ` · ${invite.programmeIds.length} programmes`)}
          {invite.returning ? " · coming back" : ""}
          {invite.sentAt ? ` · sent ${formatDay(invite.sentAt.toISOString().slice(0, 10))}` : ""}
        </span>
      </span>
      {invite.state === "expired" ? (
        <span className="inline-flex h-6 items-center rounded-full bg-[rgb(242_84_45/0.14)] px-2.5 text-xs font-semibold text-accent-ink">
          Expired
        </span>
      ) : (
        <span className="inline-flex h-6 items-center rounded-full bg-[rgb(120_170_230/0.22)] px-2.5 text-xs font-semibold text-[#1F4E86]">
          Pending
        </span>
      )}
      {note && (
        <span role="status" className="text-[13px] text-muted">
          {note}
        </span>
      )}
      <span className="flex gap-2">
        <Button className="btn btn-glass btn-small" onClick={() => act("resend")}>
          Resend
        </Button>
        <Button className="btn btn-glass btn-small" onClick={() => act("cancel")}>
          Cancel invite
        </Button>
      </span>
    </li>
  );
}

const NEW_COMPANY = "new";

/** Invites someone by email: a team member with roles, or a client of one of the companies. */
function InviteForm({ initialEmail }: { initialEmail: string }) {
  const queryClient = useQueryClient();
  const { me } = Route.useRouteContext();
  const kinds: Array<Kind> = [
    ...(can(me, "people.invite.staff") ? (["team"] as const) : []),
    ...(can(me, "people.invite.client") ? (["client"] as const) : []),
  ];
  const companies = useQuery({
    ...orpc.company.list.queryOptions(),
    enabled: can(me, "company.view.all"),
  });
  const roles = useQuery(orpc.role.list.queryOptions());
  const [email, setEmail] = useState(initialEmail);
  const [kind, setKind] = useState<Kind>(kinds[0] ?? "team");
  const [chosenRoles, setChosenRoles] = useState<Array<string>>([]);
  const role = kind;
  const offered: Array<Role> = (roles.data ?? []).filter(
    (one) => one.client === (kind === "client"),
  );
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [companyName, setCompanyName] = useState("");
  const [programmeIds, setProgrammeIds] = useState<Array<string> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const list = companies.data ?? [];
  const chosen = companyId ?? list[0]?.id ?? NEW_COMPANY;
  const programmes = useProgrammes(role === "client" && chosen !== NEW_COMPANY ? chosen : null);
  const chosenName =
    chosen === NEW_COMPANY
      ? "New company"
      : (list.find((one) => one.id === chosen)?.name ?? "Company");

  return (
    <form
      className="glass glass-card flex flex-col gap-4 p-6"
      aria-labelledby="invite-heading"
      onSubmit={(event) => event.preventDefault()}
    >
      <div className="flex flex-col gap-1">
        <h2 id="invite-heading" className="m-0 text-[20px] font-bold tracking-[-0.02em]">
          Invite someone
        </h2>
        <p className="m-0 text-[14px] text-muted">
          They get an email with a link that signs them in.
        </p>
      </div>
      {kinds.length > 1 && (
        <div
          role="radiogroup"
          aria-label="Who they are"
          className="glass flex w-fit gap-1 rounded-[22px] p-1"
        >
          {kinds.map((one) => (
            <button
              key={one}
              type="button"
              role="radio"
              aria-checked={kind === one}
              onClick={() => {
                setKind(one);
                setChosenRoles([]);
                setProgrammeIds(null);
              }}
              className={`h-9 rounded-full px-4 text-[14px] font-semibold focus-visible:shadow-[var(--bw-focus)] focus-visible:outline-none ${
                kind === one ? "bg-white/90 shadow-[0_2px_8px_rgb(20_20_22/0.08)]" : "text-muted"
              }`}
            >
              {one === "team" ? "Team member" : "Client"}
            </button>
          ))}
        </div>
      )}
      <div className="grid gap-4 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <Field>
          <FieldLabel className="label">Email</FieldLabel>
          <Input
            required
            type="email"
            autoComplete="off"
            value={email}
            onValueChange={(value) => setEmail(value)}
            placeholder="name@example.com"
            className="control"
          />
        </Field>
        {role === "client" && (
          <div>
            <span className="label" id="invite-company">
              Company
            </span>
            <Menu>
              <MenuTrigger
                className="control flex cursor-pointer items-center justify-between text-left"
                aria-labelledby="invite-company"
              >
                <span className="truncate">{chosenName}</span>
                <Icon name="chevron" size={16} />
              </MenuTrigger>
              <MenuContent
                side="bottom"
                align="start"
                sideOffset={8}
                collisionPadding={16}
                className="glass glass-card z-20 max-h-[320px] min-w-[240px] overflow-y-auto !bg-[var(--bw-glass-solid)] p-1.5"
              >
                <MenuRadioGroup
                  value={chosen}
                  onValueChange={(id) => {
                    setCompanyId(id);
                    setProgrammeIds(null);
                  }}
                >
                  {list.map((one) => (
                    <MenuRadioItem closeOnSelect key={one.id} value={one.id} className="menu-item">
                      {one.name}
                    </MenuRadioItem>
                  ))}
                  <MenuRadioItem closeOnSelect value={NEW_COMPANY} className="menu-item">
                    <Icon name="plus" size={15} />
                    New company…
                  </MenuRadioItem>
                </MenuRadioGroup>
              </MenuContent>
            </Menu>
          </div>
        )}
        {role === "client" && chosen === NEW_COMPANY && (
          <Field className="md:col-start-3">
            <FieldLabel className="label">Company name</FieldLabel>
            <Input
              required
              maxLength={120}
              value={companyName}
              onValueChange={(value) => setCompanyName(value)}
              placeholder="Oro Coffee"
              className="control"
            />
          </Field>
        )}
      </div>
      <div className="flex flex-col gap-2">
        <span className="label !mb-0" id="invite-roles">
          {kind === "client" ? "Client roles" : "Roles"}
        </span>
        <RolePicker
          roles={offered}
          value={chosenRoles}
          onChange={setChosenRoles}
          labelledBy="invite-roles"
        />
      </div>
      {kind === "client" && (
        <ProgrammeAccessField
          programmes={programmes.data?.programmes ?? []}
          value={programmeIds}
          onChange={setProgrammeIds}
        />
      )}
      {programmes.isError && (
        <p role="alert" className="m-0 text-sm text-bad">
          Could not load programmes.
        </p>
      )}
      {error && (
        <p role="alert" className="field-error m-0">
          {error}
        </p>
      )}
      {sent && (
        <p role="status" className="m-0 text-[14px] font-medium text-[#1E7A4F]">
          {sent}
        </p>
      )}
      <div className="flex justify-end">
        <SubmitButton
          className="btn btn-accent"
          onSubmit={async () => {
            setError(null);
            setSent(null);
            if (chosenRoles.length === 0) {
              setError("Pick at least one role.");
              return;
            }
            try {
              let company: string | undefined;
              if (role === "client") {
                company =
                  chosen === NEW_COMPANY
                    ? (await client.company.create({ name: companyName.trim() })).id
                    : chosen;
              }
              const made = await client.invitation.create({
                email: email.trim(),
                roleIds: chosenRoles,
                companyId: company,
                programmeIds: role === "client" ? programmeIds : undefined,
              });
              setSent(`Invite sent to ${made.email}.`);
              setEmail("");
              setCompanyName("");
              setProgrammeIds(null);
              await queryClient.invalidateQueries();
            } catch (error_) {
              setError(
                error_ instanceof ORPCError && error_.code === "CONFLICT"
                  ? "They are already a member here."
                  : error_ instanceof ORPCError && error_.code === "FORBIDDEN"
                    ? error_.message
                    : error_ instanceof ORPCError && error_.code === "BAD_GATEWAY"
                      ? "The email could not be sent. Check the instance's mail settings."
                      : "Could not send the invite. Check the address and try again.",
              );
            }
          }}
        >
          <Icon name="mail" size={17} />
          Send invite
        </SubmitButton>
      </div>
    </form>
  );
}
