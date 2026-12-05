// Quick add: one line that makes a task, on the caller unless the page says otherwise. Enter
// adds and keeps the line open for the next one; Esc leaves it. `C` (or the page's key) focuses it.
import { useQueryClient } from "@tanstack/react-query";
import { forwardRef, useImperativeHandle, useRef, useState } from "react";

import { taskKey } from "#/lib/format.ts";
import { useKeys } from "#/lib/keys/index.ts";
import { client } from "#/lib/orpc.ts";
import { refreshWork } from "#/lib/task-actions.tsx";
import { Glyph } from "#/ui/icons.tsx";
import { Kbd } from "#/ui/kbd.tsx";
import { toast } from "#/ui/toast.tsx";

export interface QuickAddHandle {
  focus: () => void;
}

export const QuickAdd = forwardRef<
  QuickAddHandle,
  {
    placeholder: string;
    /** Puts it on a project, or makes it a subtask. */
    projectId?: string;
    parentId?: string;
    /** The key that focuses it, registered while shown. Leave out for none. */
    keys?: string;
    /** "New task" in ⌘K. */
    title?: string;
    onAdded?: (task: { id: string; number: number }) => void;
    className?: string;
  }
>(function QuickAdd({ placeholder, projectId, parentId, keys, title, onAdded, className }, ref) {
  const queryClient = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [pending, setPending] = useState(0);
  useImperativeHandle(ref, () => ({ focus: () => input.current?.focus() }), []);
  useKeys(
    keys
      ? [
          {
            id: `quick-add.${parentId ?? projectId ?? "mine"}`,
            keys,
            title: title ?? "New task",
            group: "Create",
            scope: "page",
            icon: <Glyph name="plus" size={14} />,
            run: () => input.current?.focus(),
          },
        ]
      : [],
  );

  const add = () => {
    const name = text.trim();
    if (!name) {
      return;
    }
    setText("");
    setPending((n) => n + 1);
    client.task
      .create({ title: name, projectId, parentId })
      .then(
        (task) => {
          refreshWork(queryClient);
          onAdded?.(task);
          toast(`Added ${taskKey(task.number)} ${task.title}`);
        },
        () => {
          setText((current) => current || name);
          toast({ message: `Couldn't add “${name}”. It's back in the box.`, tone: "bad" });
        },
      )
      .finally(() => setPending((n) => n - 1));
  };

  return (
    <label
      className={`group flex h-10 items-center gap-2.5 rounded-[12px] px-3 text-base text-muted transition-colors focus-within:bg-glass-strong focus-within:shadow-[var(--shadow-lift)] hover:bg-glass-hover ${className ?? ""}`}
    >
      <Glyph name="plus" size={14} className={pending > 0 ? "animate-pulse" : undefined} />
      <input
        ref={input}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            add();
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            setText("");
            input.current?.blur();
          }
        }}
        placeholder={placeholder}
        aria-label={placeholder}
        maxLength={500}
        className="min-w-0 flex-1 border-0 bg-transparent p-0 font-[inherit] text-ink outline-none placeholder:text-faint"
      />
      {text.trim() ? (
        <span className="flex items-center gap-1 text-xs text-faint">
          <Kbd>↵</Kbd> add
        </span>
      ) : (
        keys && (
          <span className="hidden text-faint group-hover:inline">
            <Kbd>{keys.toUpperCase()}</Kbd>
          </span>
        )
      )}
    </label>
  );
});
