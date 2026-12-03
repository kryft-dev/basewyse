// End-to-end check of a running stack: magic-link sign-in through Mailpit, a workspace, a task
// in the inbox, a second session that hears about it over the realtime socket, a project
// with a task that shows in My work, and a deal won into a project.
//
//   vp run @basewyse/api#smoke   # against `vp run dev`, or the stack started with docker-compose.dev.yml
//
// Mail must go to Mailpit (docker-compose.dev.yml, :58025); set MAILPIT_URL if it is elsewhere.
//
// It signs in as a new address on example.com each run, so it never emails anyone real.
import { z } from "zod";

import { createApiClient } from "../src/client.ts";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const MAILPIT_URL = process.env.MAILPIT_URL ?? "http://localhost:58025";
const email = `smoke-${Date.now()}@example.com`;

function step(message: string) {
  process.stdout.write(`- ${message}\n`);
}

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(`Failed: ${message}`);
  }
}

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

const MailpitSearch = z.object({
  messages: z.array(z.object({ ID: z.string(), Created: z.string() })),
});
const MailpitMessage = z.object({ Text: z.string() });
const OpenApiDocument = z.object({ paths: z.record(z.string(), z.object({}).loose()) });

/** Asks for a magic link, reads it out of Mailpit, and follows it the way the landing page does. */
async function signIn(): Promise<string> {
  const before = Date.now();
  const requested = await fetch(`${BASE_URL}/api/auth/sign-in/magic-link`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: BASE_URL },
    body: JSON.stringify({ email, callbackURL: "/" }),
  });
  assert(
    requested.ok,
    `magic link request returned ${requested.status}: ${await requested.text()}`,
  );

  let link: string | undefined;
  for (let attempt = 0; attempt < 40 && !link; attempt++) {
    await sleep(250);
    const search = await fetch(
      `${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`,
    );
    const { messages } = MailpitSearch.parse(await search.json());
    const fresh = messages.find((message) => Date.parse(message.Created) >= before - 1000);
    if (fresh) {
      const message = MailpitMessage.parse(
        await (await fetch(`${MAILPIT_URL}/api/v1/message/${fresh.ID}`)).json(),
      );
      link = /https?:\/\/\S+\/sign-in\/link\?\S+/.exec(message.Text)?.[0];
    }
  }
  assert(link !== undefined, "the sign-in email reached Mailpit with a /sign-in/link URL");

  const token = new URL(link).searchParams.get("token");
  assert(token !== null, "the link carries a token");
  const verified = await fetch(
    `${BASE_URL}/api/auth/magic-link/verify?token=${encodeURIComponent(token)}`,
    {
      redirect: "manual",
    },
  );
  const cookie = verified.headers
    .getSetCookie()
    .map((header) => header.split(";")[0])
    .join("; ");
  assert(
    verified.ok && cookie.includes("session_token"),
    `verifying the link set a session cookie (${verified.status})`,
  );
  return cookie;
}

function apiFor(cookie: string) {
  return createApiClient({ url: `${BASE_URL}/api/rpc`, headers: () => ({ cookie }) });
}

function openSocket(cookie?: string) {
  const url = `${BASE_URL.replace(/^http/, "ws")}/api/socket`;
  // Node's WebSocket (undici) accepts headers; browsers send the cookie on their own.
  const socket = new WebSocket(url, { headers: cookie ? { cookie } : {} });
  const messages: Array<string> = [];
  socket.addEventListener("message", (event) => messages.push(String(event.data)));
  const opened = new Promise<boolean>((resolve) => {
    socket.addEventListener("open", () => resolve(true));
    socket.addEventListener("error", () => resolve(false));
    socket.addEventListener("close", () => resolve(false));
  });
  return { socket, messages, opened };
}

async function waitFor(messages: Array<string>, text: string, ms = 5000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (messages.some((message) => message.includes(text))) {
      return true;
    }
    await sleep(50);
  }
  return false;
}

step(`health: ${JSON.stringify(await (await fetch(`${BASE_URL}/api/health`)).json())}`);

const first = await signIn();
step(`signed in as ${email} via the magic link from Mailpit`);
const api = apiFor(first);
const me = await api.me();
assert(
  me.user.email === email && me.activeWorkspaceId === null,
  "me() shows the new user with no workspace",
);

await api.setName({ name: "Smoke Test" });
const workspace = await api.workspace.create({ name: "Smoke Studio" });
step(`created workspace ${workspace.name} (${workspace.id})`);

const second = await signIn();
const otherDevice = apiFor(second);
await otherDevice.workspace.setActive({ workspaceId: workspace.id });
step("signed in a second session and switched it to the workspace");

const anonymous = openSocket();
assert(!(await anonymous.opened), "the socket refuses a connection with no session");
step("socket refuses anonymous connections");

const live = openSocket(second);
assert(await live.opened, "the second session's socket opened");
assert(await waitFor(live.messages, '"ready"'), "the socket said ready");
step("second session's socket is live");

const task = await api.task.create({ title: "Send the Oro Coffee proposal" });
const inbox = await api.inbox.list();
assert(
  inbox.items.some((item) => item.id === task.id),
  "the new task is in the inbox",
);
step(`created a task; inbox has ${inbox.items.length} item(s)`);
assert(
  await waitFor(live.messages, task.id),
  "the second session got a task.changed event for the new task",
);
step("second session received the WebSocket event for the new task");

await api.task.complete({ id: task.id });
assert((await api.inbox.list()).items.length === 0, "the inbox is empty after completing the task");
const deadline = Date.now() + 5000;
while (
  live.messages.filter((message) => message.includes(task.id)).length < 2 &&
  Date.now() < deadline
) {
  await sleep(50);
}
assert(
  live.messages.filter((message) => message.includes(task.id)).length >= 2,
  "the socket heard about the completion",
);
step("completed the task; inbox is empty and the socket heard about it");

const oro = await api.company.create({ name: "Oro Coffee" });
const project = await api.project.create({ name: "Oro website", companyId: oro.id });
assert(
  await waitFor(live.messages, project.id),
  "the second session got a project.changed event for the new project",
);
const projectTask = await api.task.create({
  title: "Draft the homepage",
  projectId: project.id,
  assigneeIds: [inbox.membershipId],
});
const work = await api.myWork.list();
assert(
  work.groups.some(
    (group) =>
      group.project?.id === project.id && group.tasks.some((item) => item.id === projectTask.id),
  ),
  "My work shows the project task under its project",
);
const page = await api.project.get({ id: project.id });
assert(
  page.company?.name === "Oro Coffee" && page.tasks.length === 1,
  "the project page shows its company and its task",
);
step("started a project for a company; its task shows in My work and on the project page");

const deal = await api.deal.create({
  title: "Oro shop",
  companyId: oro.id,
  valueMinor: 1_500_000,
  currency: "USD",
  stage: "proposal",
});
assert(
  await waitFor(live.messages, deal.id),
  "the second session got a deal.changed event for the new deal",
);
assert(
  (await api.deal.list()).some((one) => one.id === deal.id && one.stage === "proposal"),
  "the Pipeline shows the deal in its stage",
);
const won = await api.deal.win({
  id: deal.id,
  reason: "Smoke test",
  project: { mode: "create" },
});
assert(won.stage === "won" && won.project !== null, "winning the deal started its project");
const wonProject = await api.project.get({ id: won.project.id });
assert(
  wonProject.name === "Oro shop" && wonProject.company?.id === oro.id,
  "the deal's project is for its company and carries its name",
);
assert(
  await waitFor(live.messages, won.project.id),
  "the second session got a project.changed event for the won deal's project",
);
step("won a deal into a project for its company; the socket heard about both");

const openApi = OpenApiDocument.parse(await (await fetch(`${BASE_URL}/api/v1/spec.json`)).json());
assert("/inbox" in openApi.paths, "the OpenAPI document lists /inbox");
const rest = await fetch(`${BASE_URL}/api/v1/inbox`, { headers: { cookie: first } });
assert(rest.ok, "GET /api/v1/inbox works with the session cookie");
step(
  `OpenAPI document lists ${Object.keys(openApi.paths).length} paths; REST /api/v1/inbox answered ${rest.status}`,
);

live.socket.close();
process.stdout.write("Smoke test passed\n");
