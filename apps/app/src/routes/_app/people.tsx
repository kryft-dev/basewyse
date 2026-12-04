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
import { client, orpc } from "#/lib/orpc.ts";
import { leadsWorkspace } from "#/lib/session.ts";

type Invitation = Awaited<ReturnType<ApiClient["invitation"]["list"]>>[number];
type Member = Awaited<ReturnType<ApiClient["member"]["people"]>>[number];
type InviteRole = "admin" | "staff" | "client";

export const Route = createFileRoute("/_app/people")({
  beforeLoad: ({ context }) => {
    // Owners and admins bring people in and see their email addresses; staff do not.
    if (!leadsWorkspace(context.workspace.role)) {
      throw redirect({ to: "/inbox" });
    }
  },
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.ensureQueryData(orpc.member.people.queryOptions()),
      context.queryClient.ensureQueryData(orpc.invitation.list.queryOptions()),
    ]),
  head: () => ({ meta: [{ title: "People · Basewyse" }] }),
  component: PeoplePage,
});

const roleWords: Record<InviteRole, string> = {
  admin: "Admin",
  staff: "Staff",
  client: "Client",
};

/** "Owner", "Staff", "Client · Oro Coffee". */
function roleLabel(role: string, company: { name: string } | null) {
  const words = role
    .split(",")
    .map((one) => one.trim())
    .map((one) => one.charAt(0).toUpperCase() + one.slice(1))
    .join(", ");
  return company ? `${words} · ${company.name}` : words;
}

function PeoplePage() {
  const people = useQuery(orpc.member.people.queryOptions());
  const invites = useQuery(orpc.invitation.list.queryOptions());
  const [prefill, setPrefill] = useState<{ email: string; key: number } | null>(null);
  const members = people.data ?? [];
  const current = members.filter((one) => !one.removedAt);
  const removed = members.filter((one) => one.removedAt);

  return (
    <>
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="m-0 text-[34px] font-bold tracking-[-0.03em]">People</h1>
        <span className="glass ml-2 inline-flex h-10 items-center rounded-[20px] px-4 text-sm font-semibold">
          {current.length} {current.length === 1 ? "member" : "members"}
        </span>
        <LiveBadge />
      </header>

      <InviteForm key={prefill?.key ?? 0} initialEmail={prefill?.email ?? ""} />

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

      <section aria-labelledby="members-heading" className="flex flex-col gap-3">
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
  const membershipId = Route.useRouteContext().me.membership?.id;
  const [confirming, setConfirming] = useState(false);
  const isOwner = member.role.split(",").includes("owner");
  return (
    <li
      className={`flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5 ${first ? "" : "border-t border-line"}`}
    >
      <Avatar name={member.name} />
      <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
        <span className="truncate text-[15px] font-semibold">{member.name}</span>
        <span className="truncate text-[13px] text-muted">{member.email}</span>
      </span>
      <span className="text-[14px] text-muted">{roleLabel(member.role, member.company)}</span>
      {onInviteAgain ? (
        <Button className="btn btn-glass btn-small" onClick={onInviteAgain}>
          Invite again
        </Button>
      ) : (
        !isOwner &&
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
    </li>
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
          {roleLabel(invite.role, invite.company)}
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

/** Invites someone by email: a teammate with a role, or a client of one of the companies. */
function InviteForm({ initialEmail }: { initialEmail: string }) {
  const queryClient = useQueryClient();
  const companies = useQuery(orpc.company.list.queryOptions());
  const [email, setEmail] = useState(initialEmail);
  const [role, setRole] = useState<InviteRole>("staff");
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [companyName, setCompanyName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const list = companies.data ?? [];
  const chosen = companyId ?? list[0]?.id ?? NEW_COMPANY;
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
          They get an email with a link that signs them in. Clients see only their company’s
          projects, invoices and client channels.
        </p>
      </div>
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
        <div>
          <span className="label" id="invite-role">
            Role
          </span>
          <Menu>
            <MenuTrigger
              className="control flex cursor-pointer items-center justify-between text-left"
              aria-labelledby="invite-role"
            >
              <span>{roleWords[role]}</span>
              <Icon name="chevron" size={16} />
            </MenuTrigger>
            <MenuContent
              side="bottom"
              align="start"
              sideOffset={8}
              collisionPadding={16}
              className="glass glass-card z-20 min-w-[240px] !bg-[var(--bw-glass-solid)] p-1.5"
            >
              <MenuRadioGroup value={role} onValueChange={(value) => setRole(value)}>
                <MenuRadioItem closeOnSelect value="staff" className="menu-item">
                  Staff: does the work on their projects
                </MenuRadioItem>
                <MenuRadioItem closeOnSelect value="admin" className="menu-item">
                  Admin: runs the whole workspace
                </MenuRadioItem>
                <MenuRadioItem closeOnSelect value="client" className="menu-item">
                  Client: sees their company’s portal
                </MenuRadioItem>
              </MenuRadioGroup>
            </MenuContent>
          </Menu>
        </div>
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
                <MenuRadioGroup value={chosen} onValueChange={setCompanyId}>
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
                role,
                companyId: company,
              });
              setSent(`Invite sent to ${made.email}.`);
              setEmail("");
              setCompanyName("");
              await queryClient.invalidateQueries();
            } catch (error_) {
              setError(
                error_ instanceof ORPCError && error_.code === "CONFLICT"
                  ? "They are already a member here."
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
