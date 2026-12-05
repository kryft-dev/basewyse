// The thread (docs/ux/README.md section 2): the breadcrumb as a glass capsule showing the object's
// chain (Client › Programme › Project › Task), each step with its glyph, the current one raised.
// Each step opens a menu of its siblings. It sits top left of every page, in the page header.
import { useRouter } from "@tanstack/react-router";
import { useRef, useState } from "react";
import type { ReactNode } from "react";

import { HrefLink } from "./href-link.tsx";
import { openMenu } from "./menu.tsx";
import type { MenuEntry } from "./menu.tsx";

export interface ThreadStepData {
  label: string;
  /** A glyph: <Glyph name="client" /> or a <Status />. */
  icon?: ReactNode;
  /** Where the step goes, as an app path: "/projects/…", "/finance?tab=ledger". */
  href?: string;
  /** The last step: raised, and the page's title for the reader. */
  current?: boolean;
  /** Its siblings, for the step's menu: other projects of this client, other pages here. */
  siblings?: ReadonlyArray<ThreadSibling> | (() => ReadonlyArray<ThreadSibling>);
}

export interface ThreadSibling {
  id: string;
  label: string;
  href: string;
  icon?: ReactNode;
  hint?: string;
  /** This step itself, ticked. */
  current?: boolean;
}

/** One step. With siblings it is a button that opens them; else a link (or plain when current). */
export function ThreadStep({ step }: { step: ThreadStepData }) {
  const router = useRouter();
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const go = (href: string) => () => void router.navigate({ href });
  const inner = (
    <>
      {step.icon && <span className="g">{step.icon}</span>}
      <span className="l">{step.label}</span>
    </>
  );
  const state = step.current ? "current" : "parent";
  if (step.siblings) {
    const siblings = step.siblings;
    return (
      <span>
        <button
          ref={ref}
          type="button"
          className="bw-step"
          data-state={state}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-current={step.current ? "page" : undefined}
          onClick={() => {
            if (!ref.current || open) {
              return;
            }
            const list = typeof siblings === "function" ? siblings() : siblings;
            const entries: Array<MenuEntry> = [
              ...(step.href && !step.current
                ? [
                    { id: "__open", label: `Open ${step.label}`, onSelect: go(step.href) },
                    { kind: "separator" as const, id: "__sep" },
                  ]
                : []),
              ...list.map((one) => ({
                id: one.id,
                label: one.label,
                icon: one.icon,
                hint: one.hint,
                checked: one.current,
                onSelect: go(one.href),
              })),
            ];
            setOpen(true);
            openMenu({
              anchor: ref.current,
              entries,
              search: list.length > 8 ? `Go to…` : undefined,
              label: `${step.label} and its siblings`,
              onClose: () => setOpen(false),
            });
          }}
        >
          {inner}
        </button>
      </span>
    );
  }
  if (step.href && !step.current) {
    return (
      <span>
        <HrefLink href={step.href} className="bw-step" data-state={state}>
          {inner}
        </HrefLink>
      </span>
    );
  }
  return (
    <span>
      <span className="bw-step" data-state={state} aria-current={step.current ? "page" : undefined}>
        {inner}
      </span>
    </span>
  );
}

/** The whole chain. The last step is current unless one says otherwise. */
export function Thread({ steps }: { steps: ReadonlyArray<ThreadStepData> }) {
  const anyCurrent = steps.some((step) => step.current);
  return (
    <nav className="bw-thread" aria-label="Where you are">
      {steps.map((step, index) => (
        <ThreadStep
          key={`${index}-${step.label}`}
          step={anyCurrent ? step : { ...step, current: index === steps.length - 1 }}
        />
      ))}
    </nav>
  );
}
