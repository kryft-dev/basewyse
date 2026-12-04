// End-to-end check of a running stack: magic-link sign-in through Mailpit, a workspace, a task
// in the inbox, a second session that hears about it over the realtime socket, a project
// with a task that shows in My work, a deal won into a project, and chat: a teammate invited
// into the workspace hears a message live, and its mention lands in their Inbox; an invoice sent
// and partly paid with the Money figures following live; and the teammate removed again.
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
async function signIn(email: string): Promise<string> {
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

const first = await signIn(email);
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

const second = await signIn(email);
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

// Chat: invite a teammate through Better Auth's invitations, put them on the project, and talk.
const teammateEmail = `smoke-teammate-${Date.now()}@example.com`;
const invited = await fetch(`${BASE_URL}/api/auth/organization/invite-member`, {
  method: "POST",
  headers: { "content-type": "application/json", origin: BASE_URL, cookie: first },
  body: JSON.stringify({ email: teammateEmail, role: "staff", organizationId: workspace.id }),
});
const invitation = z.object({ id: z.string() }).parse(await invited.json());
const teammateCookie = await signIn(teammateEmail);
const accepted = await fetch(`${BASE_URL}/api/auth/organization/accept-invitation`, {
  method: "POST",
  headers: { "content-type": "application/json", origin: BASE_URL, cookie: teammateCookie },
  body: JSON.stringify({ invitationId: invitation.id }),
});
assert(accepted.ok, `the teammate accepted the invitation (${accepted.status})`);
const teammate = apiFor(teammateCookie);
await teammate.workspace.setActive({ workspaceId: workspace.id });
const teammateId = (await teammate.inbox.list()).membershipId;
await api.project.addMember({ projectId: project.id, membershipId: teammateId });
step(`invited ${teammateEmail} as staff and put them on the project`);

const projectPage = await api.project.get({ id: project.id });
const internal = projectPage.channels.find((one) => one.kind === "project");
const clientChannel = projectPage.channels.find((one) => one.kind === "client");
assert(
  internal !== undefined && clientChannel !== undefined,
  "the project has an internal and a client channel",
);
const general = (await api.channel.list()).channels.find((one) => one.kind === "general");
assert(general !== undefined, "the workspace has a general channel");
step("the workspace has #general; the project has its internal and client channels");

const teammateLive = openSocket(teammateCookie);
assert(await teammateLive.opened, "the teammate's socket opened");
assert(await waitFor(teammateLive.messages, '"ready"'), "the teammate's socket said ready");
const sent = await api.message.send({
  channelId: internal.id,
  body: "@Teammate can you take the homepage copy?",
  mentionIds: [teammateId],
});
assert(
  await waitFor(teammateLive.messages, sent.id),
  "the teammate's socket got message.created for the message",
);
assert(
  await waitFor(live.messages, sent.id),
  "the second session of the sender got message.created too",
);
const seen = await teammate.message.list({ channelId: internal.id });
assert(
  seen.messages.some((one) => one.id === sent.id && one.body === sent.body),
  "the teammate reads the message in the channel's history",
);
const unread = (await teammate.channel.list()).channels.find((one) => one.id === internal.id);
assert(
  unread?.unreadCount === 1 && unread.mentionCount === 1,
  `the channel shows 1 unread mention for the teammate (${unread?.unreadCount}/${unread?.mentionCount})`,
);
const teammateInbox = await teammate.inbox.list();
assert(
  teammateInbox.mentions.some((one) => one.messageId === sent.id),
  "the mention is in the teammate's Inbox",
);
step("sent a message mentioning the teammate; both sockets heard it and it is in their Inbox");

await teammate.channel.markRead({ id: internal.id });
assert(
  (await teammate.inbox.list()).mentions.length === 0,
  "reading the channel clears the mention from the Inbox",
);
step("the teammate read the channel; the mention left their Inbox");

// A general channel the teammate is not in: they must not hear its private messages.
const privateChannel = await api.channel.create({ name: "owners", isPrivate: true });
const secret = await api.message.send({ channelId: privateChannel.id, body: "Just us" });
assert(await waitFor(live.messages, secret.id), "the sender's other session heard the message");
await sleep(500);
assert(
  !teammateLive.messages.some((message) => message.includes(secret.id)),
  "the teammate's socket never got the private channel's message",
);
step("a private channel's message reached its member's socket and not the teammate's");

// Money: an invoice for the company, sent and partly paid, with the figures following live.
const amountFor = (list: Array<{ currency: string; minor: number }>) =>
  list.find((one) => one.currency === "USD")?.minor ?? 0;
const before = await api.money.summary();
const draft = await api.invoice.create({
  companyId: oro.id,
  projectId: project.id,
  currency: "USD",
  lines: [
    { description: "Homepage design", quantity: 1, unitPriceMinor: 250_000 },
    { description: "Copywriting, hours", quantity: 2.5, unitPriceMinor: 8000 },
  ],
});
assert(draft.state === "draft" && draft.totalMinor === 270_000, "the draft adds up its lines");
const issued = await api.invoice.send({ id: draft.id });
assert(issued.number !== null && issued.state === "sent", "sending gave the invoice a number");
assert(
  await waitFor(live.messages, draft.id),
  "the owner's other session got invoice.changed for it",
);
const afterSend = await otherDevice.money.summary();
assert(
  amountFor(afterSend.invoicedThisMonth) - amountFor(before.invoicedThisMonth) === 270_000 &&
    amountFor(afterSend.owed) - amountFor(before.owed) === 270_000,
  "the other session's figures show it invoiced and owed",
);
step(`sent invoice #${issued.number} for $2,700.00; the other session heard and its figures moved`);

const heardBefore = live.messages.filter((message) => message.includes(draft.id)).length;
const partly = await api.payment.record({
  invoiceId: draft.id,
  amountMinor: 100_000,
  method: "bank_transfer",
  reference: "SMOKE-1",
});
assert(
  partly.state === "partly_paid" && partly.dueMinor === 170_000,
  "a part payment leaves it partly paid with the rest owed",
);
const paymentDeadline = Date.now() + 5000;
while (
  live.messages.filter((message) => message.includes(draft.id)).length <= heardBefore &&
  Date.now() < paymentDeadline
) {
  await sleep(50);
}
assert(
  live.messages.filter((message) => message.includes(draft.id)).length > heardBefore,
  "the other session heard about the payment",
);
const afterPay = await otherDevice.money.summary();
assert(
  amountFor(afterPay.paidThisMonth) - amountFor(before.paidThisMonth) === 100_000 &&
    amountFor(afterPay.owed) - amountFor(before.owed) === 170_000,
  "the figures show it paid in part, the rest still owed",
);
assert(
  !teammateLive.messages.some((message) => message.includes(draft.id)),
  "the staff teammate's socket never heard about the invoice",
);
const staffMoney = await teammate.money.summary().then(
  () => "allowed",
  () => "refused",
);
assert(staffMoney === "refused", "staff cannot see the money figures");
step("recorded a $1,000.00 payment: partly paid, figures updated live; staff heard nothing");

// Removing the teammate: their history stays, their socket closes at once.
const closed = new Promise<boolean>((resolve) => {
  teammateLive.socket.addEventListener("close", () => resolve(true));
  setTimeout(() => resolve(false), 5000);
});
await api.member.remove({ id: teammateId });
assert(await closed, "the removed teammate's socket closed straight away");
const refused = await teammate.inbox.list().then(
  () => "allowed",
  () => "refused",
);
assert(refused === "refused", "the removed teammate reaches nothing");
const history = await api.message.list({ channelId: internal.id });
assert(
  history.messages.some((one) => one.id === sent.id),
  "the messages around them stay in the channel",
);
step("removed the teammate: their socket closed, the API refuses them, history stays");

live.socket.close();
process.stdout.write("Smoke test passed\n");
