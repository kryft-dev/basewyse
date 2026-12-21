import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { Icon } from "#/components/icons.tsx";
import { approvalWords, Pill, saveFile } from "#/components/production.tsx";
import { client, orpc } from "#/lib/orpc.ts";

export const Route = createFileRoute("/portal/approvals/$approvalId")({
  loader: ({ context, params }) =>
    context.queryClient.ensureQueryData(
      orpc.portal.approvals.get.queryOptions({ input: { id: params.approvalId } }),
    ),
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.title ?? "Approval" }] }),
  component: PortalApproval,
  errorComponent: () => (
    <section className="glass glass-card px-6 py-14 text-center">
      <p className="m-0 text-[17px] font-semibold">This approval is not here</p>
      <p className="mt-1.5 mb-0 text-[15px] text-muted">
        <Link to="/portal" className="font-semibold text-ink">
          Back to your projects
        </Link>
      </p>
    </section>
  ),
});

/**
 * One approval the agency asked of the client: what to look at, and a yes or no with a note. The
 * decision is a record with their name on it, which a final render waits for.
 */
function PortalApproval() {
  const { approvalId } = Route.useParams();
  const queryClient = useQueryClient();
  const page = useQuery({
    ...orpc.portal.approvals.get.queryOptions({ input: { id: approvalId } }),
    retry: false,
  });
  const [note, setNote] = useState("");
  const [preview, setPreview] = useState<{ url: string; type: string; file: File } | null>(null);
  const hasFile = page.data?.asset !== null && page.data?.asset !== undefined;
  useEffect(() => {
    if (!hasFile) {
      return;
    }
    let url = "";
    void client.portal.approvals.file({ id: approvalId }).then((file) => {
      url = URL.createObjectURL(file);
      setPreview({ url, type: file.type, file });
    });
    return () => {
      if (url) {
        URL.revokeObjectURL(url);
      }
    };
  }, [approvalId, hasFile]);
  const decide = useMutation({
    mutationFn: (decision: "approved" | "rejected") =>
      client.portal.approvals.decide({ id: approvalId, decision, note: note.trim() || undefined }),
    onSettled: () => queryClient.invalidateQueries(),
  });

  if (page.isError) {
    return (
      <Link to="/portal" className="btn btn-glass btn-small w-fit">
        Back to your portal
      </Link>
    );
  }
  if (!page.data) {
    return null;
  }
  const approval = page.data;
  const pending = approval.status === "pending";

  return (
    <>
      <Link
        to={approval.project ? "/portal/projects/$projectId" : "/portal"}
        params={{ projectId: approval.project?.id ?? "" }}
        className="btn btn-glass btn-small w-fit gap-1.5 pr-4 pl-3 text-ink no-underline"
      >
        <Icon name="back" size={16} />
        {approval.project?.name ?? "Your projects"}
      </Link>
      <header className="flex flex-wrap items-end gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-sm font-semibold text-muted">
            {approval.kind === "preview" ? "Preview to approve" : "Approval"} · asked by{" "}
            {approval.requestedBy.name}
          </span>
          <h1 className="m-0 text-[34px] leading-tight font-bold tracking-[-0.03em]">
            {approval.title}
          </h1>
        </div>
        <span className="mb-1.5">
          <Pill
            tone={
              approval.status === "approved"
                ? "good"
                : approval.status === "rejected"
                  ? "bad"
                  : approval.status === "pending"
                    ? "wait"
                    : "plain"
            }
          >
            {approvalWords[approval.status]}
          </Pill>
        </span>
      </header>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <section aria-label="What to look at" className="glass glass-card flex flex-col gap-3 p-5">
          {preview ? (
            preview.type.startsWith("video/") ? (
              <video
                src={preview.url}
                controls
                className="max-h-[70dvh] w-full rounded-[22px] bg-ink"
              />
            ) : preview.type.startsWith("image/") ? (
              <img
                src={preview.url}
                alt={approval.asset?.name ?? "Preview"}
                className="max-h-[70dvh] w-full rounded-[22px] object-contain"
              />
            ) : (
              <button
                type="button"
                className="btn btn-glass w-fit"
                onClick={() => saveFile(preview.file, approval.asset?.fileName)}
              >
                <Icon name="download" size={16} />
                Download {approval.asset?.name}
              </button>
            )
          ) : hasFile ? (
            <p className="m-0 text-[15px] text-muted">Loading the preview…</p>
          ) : null}
          {approval.linkUrl && (
            <a
              href={approval.linkUrl}
              target="_blank"
              rel="noreferrer noopener"
              className="btn btn-glass w-fit text-ink no-underline"
            >
              Open the link
            </a>
          )}
          {approval.details ? (
            <p className="m-0 text-[15px] leading-relaxed whitespace-pre-wrap">
              {approval.details}
            </p>
          ) : (
            !hasFile &&
            !approval.linkUrl && <p className="m-0 text-[15px] text-muted">Nothing attached.</p>
          )}
        </section>

        <section
          aria-label="Your decision"
          className="glass glass-card flex flex-col gap-3 self-start p-5"
        >
          <h2 className="m-0 text-[17px] font-bold">Your decision</h2>
          {pending ? (
            <>
              <p className="m-0 text-[14px] text-muted">
                Your answer is recorded with your name.
                {approval.kind === "preview" && " The final render goes ahead once you approve."}
              </p>
              <label className="flex flex-col">
                <span className="label">Note for the team</span>
                <textarea
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  rows={4}
                  className="control !h-auto py-3"
                  placeholder="What to change, or that it is good to go"
                />
              </label>
              {decide.isError && (
                <p role="alert" className="field-error m-0">
                  {decide.error instanceof Error ? decide.error.message : "That did not work."}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn btn-accent flex-1"
                  disabled={decide.isPending}
                  onClick={() => decide.mutate("approved")}
                >
                  <Icon name="check" size={17} />
                  Approve
                </button>
                <button
                  type="button"
                  className="btn btn-glass flex-1"
                  disabled={decide.isPending}
                  onClick={() => decide.mutate("rejected")}
                >
                  Ask for changes
                </button>
              </div>
            </>
          ) : (
            <p className="m-0 text-[15px]">
              {approval.status === "withdrawn"
                ? "The team withdrew this request."
                : `You ${approval.status === "approved" ? "approved" : "asked for changes"}${
                    approval.decidedAt ? ` on ${approval.decidedAt.toLocaleDateString()}` : ""
                  }.`}
              {approval.note && <span className="mt-2 block text-muted">“{approval.note}”</span>}
            </p>
          )}
        </section>
      </div>
    </>
  );
}
