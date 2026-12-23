// Words and rules for chat shared by the Chat tab, a channel and the Inbox (CONTEXT.md: Conversation).
import type { Channel } from "./api";

/** How a channel is named on screen: `# general`, or its project's name. */
export function channelTitle(channel: Pick<Channel, "kind" | "name">) {
  return channel.kind === "general" ? `# ${channel.name}` : channel.name;
}

/** What a channel is, and for a client channel, who it is with, so nobody forgets who reads it. */
export function kindWords(channel: Pick<Channel, "kind" | "company" | "isPrivate">) {
  if (channel.kind === "client") {
    return `Client channel${channel.company ? ` · ${channel.company.name}` : ""}`;
  }
  if (channel.kind === "project") {
    return "Internal";
  }
  if (channel.kind === "direct") {
    return "Direct";
  }
  return channel.isPrivate ? "Private" : "Public";
}

interface Person {
  id: string;
  name: string;
}

/** The people a text mentions: everyone whose `@Name` is in it, longest names first. */
export function mentionedIn(text: string, people: ReadonlyArray<Person>, me: string | null) {
  const ids: Array<string> = [];
  let rest = text;
  for (const person of [...people].sort((a, b) => b.name.length - a.name.length)) {
    const token = `@${person.name}`;
    if (person.id !== me && rest.includes(token)) {
      ids.push(person.id);
      rest = rest.replaceAll(token, "");
    }
  }
  return ids;
}

export function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return (
    (parts[0]?.[0] ?? "") + (parts.length > 1 ? (parts.at(-1)?.[0] ?? "") : (parts[0]?.[1] ?? ""))
  ).toUpperCase();
}

/** Whether `query` starts the name or one of its words, so "@li" offers Lina but not Malik. */
export function startsAWord(name: string, query: string) {
  const wanted = query.toLowerCase();
  const words = name.toLowerCase().split(/\s+/);
  return words.some((_, index) => words.slice(index).join(" ").startsWith(wanted));
}

/** History pages arrive newest page first, with each page in the server's oldest-first order. */
export function messageHistory<Message extends { id: string }>(
  pages: ReadonlyArray<{ messages: ReadonlyArray<Message> }>,
) {
  return {
    newestMessageId: pages[0]?.messages.at(-1)?.id,
    newestFirst: pages.flatMap(({ messages }) => [...messages].reverse()),
  };
}
