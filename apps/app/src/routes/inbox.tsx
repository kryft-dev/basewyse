import { Button } from "@ui-sdk/react/button";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { useRef, useState } from "react";

import { AppShell } from "#/components/app-shell.tsx";
import { Icon } from "#/components/icons.tsx";
import { useLiveInbox } from "#/lib/live.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { getMe } from "#/lib/session.ts";

export const Route = createFileRoute("/inbox")({
  beforeLoad: async () => {
    const me = await getMe();
    if (!me) {
      throw redirect({ to: "/sign-in" });
    }
    if (!me.activeWorkspaceId) {
      throw redirect({ to: "/" });
    }
    const workspaces = await client.workspace.list();
    const workspace = workspaces.find((item) => item.id === me.activeWorkspaceId);
    if (!workspace) {
      throw redirect({ to: "/" });
    }
    return { me, workspace };
  },
  loader: ({ context }) => context.queryClient.ensureQueryData(orpc.inbox.list.queryOptions()),
  head: () => ({ meta: [{ title: "Inbox · Basewyse" }] }),
  component: InboxPage,
});

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
const dayFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });

function when(date: Date) {
  const today = new Date();
  return date.toDateString() === today.toDateString()
    ? timeFormat.format(date)
    : dayFormat.format(date);
}

function InboxPage() {
  const { me, workspace } = Route.useRouteContext();
  const queryClient = useQueryClient();
  const live = useLiveInbox();
  const inbox = useQuery(orpc.inbox.list.queryOptions());
  const items = inbox.data?.items ?? [];

  const complete = useMutation(
    orpc.task.complete.mutationOptions({
      // Take the row out at once; the refetch afterwards confirms it.
      onMutate: async ({ id }) => {
        await queryClient.cancelQueries({ queryKey: orpc.inbox.key() });
        const before = queryClient.getQueryData(orpc.inbox.list.queryKey());
        queryClient.setQueryData(orpc.inbox.list.queryKey(), (old) =>
          old ? { ...old, items: old.items.filter((item) => item.id !== id) } : old,
        );
        return { before };
      },
      onError: (_error, _input, context) => {
        queryClient.setQueryData(orpc.inbox.list.queryKey(), context?.before);
      },
      onSettled: () => queryClient.invalidateQueries({ queryKey: orpc.inbox.key() }),
    }),
  );

  return (
    <AppShell
      workspaceName={workspace.name}
      userName={me.user.name}
      inboxCount={inbox.data?.items.length}
    >
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="m-0 text-[34px] font-bold tracking-[-0.03em]">Inbox</h1>
        <div className="glass ml-2 flex rounded-[20px] p-1">
          <span className="inline-flex h-8 items-center rounded-[16px] bg-white px-3.5 text-sm font-semibold shadow-[0_2px_8px_rgb(20_20_22/0.1)]">
            Needs you · {items.length}
          </span>
        </div>
        <LiveBadge state={live} />
      </header>

      <AddTask />

      <section aria-label="Needs you" className="glass glass-card overflow-hidden">
        {inbox.isError ? (
          <p className="m-0 px-6 py-10 text-center text-[15px] text-muted">
            We could not load your inbox. It will retry on its own.
          </p>
        ) : items.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <p className="m-0 text-[17px] font-semibold">Nothing needs you</p>
            <p className="mt-1.5 mb-0 text-[15px] text-muted">
              Add a task above, and it will show up here.
            </p>
          </div>
        ) : (
          <ul className="m-0 list-none p-0">
            {items.map((item, index) => (
              <li
                key={item.id}
                className={`grid grid-cols-[12px_minmax(0,1fr)_auto] items-center gap-4 px-5 py-4 sm:grid-cols-[12px_minmax(0,1fr)_80px_120px] ${index > 0 ? "border-t border-line" : ""}`}
              >
                <span className="size-2.5 rounded-full bg-accent" aria-hidden="true" />
                <div className="flex min-w-0 flex-col gap-[3px]">
                  <span className="text-xs font-semibold text-muted">Task</span>
                  <span className="text-[15px] font-semibold [overflow-wrap:anywhere] sm:truncate">
                    {item.title}
                  </span>
                  <span className="truncate text-[13px] text-muted">
                    From{" "}
                    {item.createdById === inbox.data?.membershipId ? "you" : item.createdByName}
                  </span>
                </div>
                <time
                  className="hidden text-right text-sm tabular-nums sm:block"
                  dateTime={item.createdAt.toISOString()}
                >
                  {when(item.createdAt)}
                </time>
                <Button
                  className="btn btn-glass btn-small justify-self-end"
                  aria-label={`Mark “${item.title}” done`}
                  onClick={() => complete.mutateAsync({ id: item.id })}
                >
                  <Icon name="check" size={15} />
                  Done
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </AppShell>
  );
}

function LiveBadge({ state }: { state: "connecting" | "live" | "offline" }) {
  const label = state === "live" ? "Live" : state === "connecting" ? "Connecting" : "Reconnecting";
  return (
    <span
      className="ml-auto inline-flex items-center gap-2 text-[13px] font-medium text-muted"
      role="status"
    >
      <span
        aria-hidden="true"
        className={`size-2 rounded-full ${state === "live" ? "bg-[#2BA36B]" : "bg-[rgb(20_20_22/0.3)]"}`}
      />
      {label}
    </span>
  );
}

function AddTask() {
  const queryClient = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState("");
  const create = useMutation(
    orpc.task.create.mutationOptions({
      onSuccess: () => queryClient.invalidateQueries({ queryKey: orpc.inbox.key() }),
    }),
  );

  return (
    <form
      className="glass flex items-center gap-2 rounded-[26px] py-1.5 pr-1.5 pl-5"
      onSubmit={(event) => {
        event.preventDefault();
        const trimmed = title.trim();
        if (!trimmed) {
          return;
        }
        create.mutate(
          { title: trimmed },
          {
            onSuccess: () => {
              setTitle("");
              input.current?.focus();
            },
          },
        );
      }}
    >
      <Field className="min-w-0 flex-1">
        <FieldLabel className="sr-only">New task</FieldLabel>
        <Input
          ref={input}
          value={title}
          onValueChange={(value) => setTitle(value)}
          placeholder="Add a task for yourself"
          maxLength={500}
          className="h-11 w-full border-0 bg-transparent text-[15px] text-ink outline-none placeholder:text-muted"
        />
      </Field>
      {create.isError && (
        <span role="alert" className="text-[13px] font-medium text-accent-ink">
          Could not add it. Try again.
        </span>
      )}
      <button
        type="submit"
        className="btn btn-ink btn-round"
        aria-label="Add task"
        disabled={create.isPending || !title.trim()}
      >
        <Icon name="plus" size={20} color="#FFFFFF" />
      </button>
    </form>
  );
}
