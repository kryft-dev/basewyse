// The glyph an Inbox entry leads with, shared by the Inbox and This week's Needs you.
import type { ReactNode } from "react";

import type { InboxEntry } from "#/lib/inbox.ts";
import { Glyph } from "#/ui/icons.tsx";
import { AgentMark } from "#/ui/people.tsx";
import { Status } from "#/ui/status.tsx";

/** A status for tasks, the kind's glyph otherwise; purple only for a brief an agent wrote. */
export function glyphOf(entry: InboxEntry): ReactNode {
  switch (entry.source) {
    case "task":
      return <Status status={entry.task.status} label="" />;
    case "approval":
      return <Glyph name="check" size={14} />;
    case "clientRequest":
      return <Status status="waiting" label="" />;
    case "signature":
      return <Glyph name="compose" size={14} />;
    case "mention":
    case "clientAsk":
      return <Glyph name="chat" size={14} />;
    case "invoice":
      return <Glyph name="invoice" size={14} />;
    case "deal":
      return <Glyph name="deal" size={14} />;
    case "brief":
      return entry.brief.byAgent ? <AgentMark /> : <Glyph name="lead" size={14} />;
  }
}
