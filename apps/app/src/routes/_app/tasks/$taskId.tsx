// A task's page (docs/ux/README.md section 9, "Task"; canvas frame 02): the thread, "3 of 12 in My
// work" with J and K through that list, the reading column and the rail. Lists, ⌘K and references
// open tasks here.
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useRef } from "react";

import { DoneButton, taskQuery, TaskView } from "#/components/work/task-view.tsx";
import { taskKey } from "#/lib/format.ts";
import { ESC, useEscape, useKeys, useSubject } from "#/lib/keys/index.ts";
import { hrefFor } from "#/lib/objects.ts";
import { useTaskActions, useTaskKeys } from "#/lib/task-actions.tsx";
import { taskTrail } from "#/lib/trail.ts";
import { IconButton } from "#/ui/button.tsx";
import { Glyph } from "#/ui/icons.tsx";
import { Dock, PageHeader } from "#/ui/pane.tsx";
import { Status } from "#/ui/status.tsx";
import { Thread } from "#/ui/thread.tsx";
import type { ThreadStepData } from "#/ui/thread.tsx";

export const Route = createFileRoute("/_app/tasks/$taskId")({
  staticData: { pane: "bare", dashboard: "work" },
  loader: async ({ context, params }) => {
    try {
      const task = await context.queryClient.ensureQueryData(taskQuery(params.taskId));
      return { title: `${taskKey(task.number)} ${task.title}` };
    } catch {
      return { title: "Task" };
    }
  },
  head: ({ loaderData }) => ({ meta: [{ title: `${loaderData?.title ?? "Task"} · Basewyse` }] }),
  component: TaskPage,
});

function TaskPage() {
  const { taskId } = Route.useParams();
  const router = useRouter();
  const task = useQuery(taskQuery(taskId)).data;
  const actions = useTaskActions();
  const trail = taskTrail.use();
  const titleRef = useRef<HTMLTextAreaElement>(null);

  const at = trail ? trail.ids.indexOf(taskId) : -1;
  const go = (step: number) => {
    const id = trail && at >= 0 ? trail.ids[at + step] : undefined;
    if (id) {
      void router.navigate({ to: "/tasks/$taskId", params: { taskId: id }, replace: true });
    }
  };
  const back = () => {
    if (trail && at >= 0) {
      void router.navigate({ href: trail.href });
    } else if (window.history.length > 1) {
      router.history.back();
    } else {
      void router.navigate({ to: "/my-work" });
    }
  };

  useTaskKeys({
    actions,
    targets: () => (task?.canWork ? [task] : []),
    scope: "page",
    prefix: "task-page",
  });
  useKeys([
    {
      id: "task-page.next",
      keys: ["j", "arrowdown"],
      title: "Next task in the list",
      group: "Task",
      scope: "page",
      enabled: Boolean(trail && at >= 0 && at < trail.ids.length - 1),
      run: () => go(1),
    },
    {
      id: "task-page.previous",
      keys: ["k", "arrowup"],
      title: "Previous task in the list",
      group: "Task",
      scope: "page",
      enabled: at > 0,
      run: () => go(-1),
    },
    {
      id: "task-page.rename",
      keys: "r",
      title: "Rename",
      group: "Task",
      scope: "page",
      subject: true,
      icon: <Glyph name="compose" size={14} />,
      enabled: Boolean(task?.canWork),
      run: () => {
        titleRef.current?.focus();
        titleRef.current?.select();
      },
    },
  ]);
  useEscape(back, ESC.back);
  useSubject(
    task
      ? {
          key: taskKey(task.number),
          label: task.title,
          icon: <Status status={task.status} label="" />,
        }
      : null,
  );

  const steps: Array<ThreadStepData> = [];
  if (task?.company) {
    steps.push({
      label: task.company.name,
      icon: <Glyph name="client" />,
      href: hrefFor(router, "client", { id: task.company.id }),
    });
  }
  if (task?.project) {
    steps.push({
      label: task.project.name,
      icon: <Glyph name="project" />,
      href: `/projects/${task.project.id}`,
    });
  } else if (task) {
    steps.push({ label: "My work", icon: <Glyph name="myWork" />, href: "/my-work" });
  }
  if (task?.parent) {
    steps.push({
      label: `${taskKey(task.parent.number)} ${task.parent.title}`,
      icon: <Glyph name="task" />,
      href: `/tasks/${task.parent.id}`,
    });
  }
  steps.push({
    label: task ? `${taskKey(task.number)} ${task.title}` : "Task",
    icon: task ? <Status status={task.status} label="" /> : <Glyph name="task" />,
    current: true,
  });

  return (
    <>
      <PageHeader
        thread={<Thread steps={steps} />}
        actions={task && <DoneButton task={task} actions={actions} />}
      >
        {trail && at >= 0 && (
          <span className="flex items-center gap-1.5 text-sm whitespace-nowrap text-muted max-md:hidden">
            {at + 1} of {trail.ids.length} in {trail.label}
            <IconButton
              icon="arrowUp"
              label="Previous task"
              keys="k"
              disabled={at === 0}
              onClick={() => go(-1)}
            />
            <IconButton
              icon="arrowDown"
              label="Next task"
              keys="j"
              disabled={at >= trail.ids.length - 1}
              onClick={() => go(1)}
            />
          </span>
        )}
      </PageHeader>
      <TaskView key={taskId} taskId={taskId} subtaskKey="c" titleRef={titleRef} />
      <Dock
        items={[
          { keys: "s", label: "status", ids: ["task-page.status"] },
          { keys: "a", label: "assign", ids: ["task-page.assign"] },
          ...(trail && at >= 0
            ? [
                {
                  keys: ["j", "k"],
                  label: "next task",
                  ids: ["task-page.next", "task-page.previous"],
                },
              ]
            : []),
          { keys: "mod+k", label: "everything", ids: ["command.open"] },
        ]}
      />
    </>
  );
}
