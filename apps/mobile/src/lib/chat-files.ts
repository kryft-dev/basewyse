import { getDocumentAsync } from "expo-document-picker";
import { Directory, File, Paths } from "expo-file-system";
import { fetch } from "expo/fetch";
import { isAvailableAsync, shareAsync } from "expo-sharing";

import type { Message } from "./api";

const MAX_ATTACHMENT_BYTES = 25_000_000;

interface ChatFileSession {
  instance: string;
  getCookie: () => Promise<string>;
}

async function request(session: ChatFileSession, path: string, body?: FormData) {
  // The same oRPC procedures through the REST endpoint, which accepts Expo's native file.
  const response = await fetch(`${session.instance}/api/v1/${path}`, {
    ...(body ? { method: "POST", body } : { method: "GET" }),
    credentials: "omit",
    headers: { cookie: await session.getCookie() },
  });
  if (!response.ok) {
    const error: unknown = await response.json().catch(() => null);
    const message =
      error && typeof error === "object" && "message" in error && typeof error.message === "string"
        ? error.message
        : undefined;
    throw new Error(message || "Could not transfer the file. Try again.");
  }
  return response;
}

export async function pickAndSendChatFile(
  session: ChatFileSession,
  input: { channelId: string; parentId?: string; body: string; mentionIds: ReadonlyArray<string> },
) {
  const picked = await getDocumentAsync({ copyToCacheDirectory: true });
  if (picked.canceled) {
    return false;
  }
  const asset = picked.assets[0];
  const file = new File(asset.uri);
  try {
    if (file.size > MAX_ATTACHMENT_BYTES) {
      throw new Error("Files in chat are up to 25 MB.");
    }
    const form = new FormData();
    form.set("file", file);
    form.set("filename", asset.name);
    if (input.parentId) {
      form.set("parentId", input.parentId);
    }
    if (input.body) {
      form.set("body", input.body);
    }
    for (const [index, id] of input.mentionIds.entries()) {
      form.set(`mentionIds[${index}]`, id);
    }
    await request(session, `channels/${input.channelId}/files`, form);
    return true;
  } finally {
    if (file.exists) {
      try {
        file.delete();
      } catch {
        // The picker cache is also cleared by the operating system.
      }
    }
  }
}

export async function openChatFile(
  session: ChatFileSession,
  attachment: Message["attachments"][number],
) {
  if (!(await isAvailableAsync())) {
    throw new Error("This device cannot open shared files.");
  }
  const response = await request(session, `attachments/${attachment.id}`);
  const directory = new Directory(Paths.cache, "chat-attachments", attachment.id);
  directory.create({ intermediates: true, idempotent: true });
  const name = attachment.name.replaceAll(/[/\\]/g, "_");
  const file = new File(directory, !name || name === "." || name === ".." ? "attachment" : name);
  await file.write(new Uint8Array(await response.arrayBuffer()));
  await shareAsync(file.uri, { mimeType: attachment.type, dialogTitle: attachment.name });
}
