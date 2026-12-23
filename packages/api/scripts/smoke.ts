// End-to-end check of a running stack: magic-link sign-in through Mailpit, a workspace, a task
// in the inbox, a second session that hears about it over the realtime socket, a project
// with a task that shows in My work, a deal won into a project, and chat: a teammate who accepts
// an invitation after sign-in hears a message live, and its mention lands in their Inbox; an invoice sent
// and partly paid with the Money figures following live; the teammate removed, and invited back
// into their own membership; and the portal: a client invited by email, who sees only their
// company's invoices and client channels, and whose message the agency hears live.
//
//   vp run @basewyse/api#smoke   # against `vp run dev`, or the stack started with docker-compose.dev.yml
//
// Mail must go to Mailpit (docker-compose.dev.yml, :58025); set MAILPIT_URL if it is elsewhere.
// Set BASEWYSE_SMOKE_JOBS=1 with a running worker and its REDIS_URL to exercise the job queue.
// On a dedicated Mailpit started with --enable-chaos, set BASEWYSE_SMOKE_INVOICE_FAILURE=1
// to reject initial invoice delivery and retry it after restoring SMTP.
//
// It signs in as a new address on example.com each run, so it never emails anyone real.
import { z } from "zod";

import { createApiClient } from "../src/client.ts";
import { jobStoreFromEnv, openJobQueue } from "../src/jobs.ts";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const MAILPIT_URL = process.env.MAILPIT_URL ?? "http://localhost:58025";
const TEST_JOBS = process.env.BASEWYSE_SMOKE_JOBS === "1";
const TEST_INVOICE_FAILURE = process.env.BASEWYSE_SMOKE_INVOICE_FAILURE === "1";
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

async function linksInMail(email: string, since: number, pattern: RegExp) {
  const search = await fetch(
    `${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`,
  );
  const { messages } = MailpitSearch.parse(await search.json());
  const links: Array<string> = [];
  for (const { ID, Created } of messages) {
    if (Date.parse(Created) < since - 1000) {
      continue;
    }
    const message = MailpitMessage.parse(
      await (await fetch(`${MAILPIT_URL}/api/v1/message/${ID}`)).json(),
    );
    const link = pattern.exec(message.Text)?.[0];
    if (link) {
      links.push(link);
    }
  }
  return links;
}

/** Polls for the first matching link in a fresh message to this address. */
async function linkInMail(email: string, since: number, pattern: RegExp) {
  for (let attempt = 0; attempt < 40; attempt++) {
    await sleep(250);
    const [link] = await linksInMail(email, since, pattern);
    if (link) {
      return link;
    }
  }
  return undefined;
}

async function rejectInvoiceMail() {
  const endpoint = `${MAILPIT_URL}/api/v1/chaos`;
  const response = await fetch(endpoint);
  assert(response.ok, "invoice failure smoke requires a dedicated Mailpit with chaos enabled");
  const original = await response.text();
  async function replace(body: string) {
    const updated = await fetch(endpoint, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body,
    });
    assert(updated.ok, `Mailpit accepted its SMTP settings (${updated.status})`);
  }
  await replace(JSON.stringify({ Recipient: { ErrorCode: 550, Probability: 100 } }));
  return () => replace(original);
}

/** The session cookie a response set. */
const sessionCookie = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((header) => header.split(";")[0])
    .join("; ");

/**
 * Reads the invite emailed to `email` out of Mailpit and accepts it the way the invite page does,
 * which signs the person in. Returns their session cookie.
 */
async function acceptInvite(email: string, since: number): Promise<string> {
  const link = await linkInMail(email, since, /https?:\/\/\S+\/invite\?token=\S+/);
  assert(link !== undefined, "the invite email reached Mailpit with an /invite link");
  const token = new URL(link).searchParams.get("token");
  assert(token !== null, "the invite link carries a token");
  const accepted = await fetch(`${BASE_URL}/api/auth/invitation/accept`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: BASE_URL },
    body: JSON.stringify({ token }),
  });
  const cookie = sessionCookie(accepted);
  assert(
    accepted.ok && cookie.includes("session_token"),
    `accepting the invite signed them in (${accepted.status})`,
  );
  return cookie;
}

/** Asks for a magic link, reads it out of Mailpit, and follows it the way the landing page does. */
async function signIn(email: string, callbackURL = "/"): Promise<string> {
  const before = Date.now();
  const requested = await fetch(`${BASE_URL}/api/auth/sign-in/magic-link`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: BASE_URL },
    body: JSON.stringify({ email, callbackURL }),
  });
  assert(
    requested.ok,
    `magic link request returned ${requested.status}: ${await requested.text()}`,
  );

  const link = await linkInMail(email, before, /https?:\/\/\S+\/sign-in\/link\?\S+/);
  assert(link !== undefined, "the sign-in email reached Mailpit with a /sign-in/link URL");

  const { searchParams } = new URL(link);
  const token = searchParams.get("token");
  assert(token !== null, "the link carries a token");
  const verify = new URL("/api/auth/magic-link/verify", BASE_URL);
  verify.searchParams.set("token", token);
  if (callbackURL !== "/") {
    assert(
      searchParams.get("callbackURL") === callbackURL,
      "sign-in mail preserves the invoice URL",
    );
    verify.searchParams.set("callbackURL", callbackURL);
  }
  const verified = await fetch(verify, { redirect: "manual" });
  const cookie = sessionCookie(verified);
  const location = verified.headers.get("location");
  assert(
    cookie.includes("session_token") &&
      (callbackURL === "/"
        ? verified.ok
        : location !== null &&
          new URL(location, BASE_URL).href === new URL(callbackURL, BASE_URL).href),
    `verifying the link set a session cookie (${verified.status})`,
  );
  return cookie;
}

function apiFor(cookie: string) {
  return createApiClient({ url: `${BASE_URL}/api/rpc`, headers: () => ({ cookie }) });
}

async function expectLandingRedirect(cookie: string, destination: string) {
  const landing = await fetch(`${BASE_URL}/`, { headers: { cookie }, redirect: "manual" });
  const location = landing.headers.get("location");
  assert(
    landing.status >= 300 &&
      landing.status < 400 &&
      location !== null &&
      new URL(location, BASE_URL).pathname === destination,
    `the landing page redirects to ${destination} (${landing.status}, ${location})`,
  );
}

/** Signs in by magic link, checks the invitation offer, and accepts it from the same session. */
async function acceptAfterSignIn(
  email: string,
  inviteId: string,
  workspace: { id: string; name: string },
  destination: "/inbox" | "/portal",
) {
  const cookie = await signIn(email);
  const recipient = apiFor(cookie);
  const landing = await fetch(`${BASE_URL}/`, { headers: { cookie }, redirect: "manual" });
  const content = await landing.text();
  assert(
    landing.ok &&
      content.includes("Your invitations") &&
      content.includes(workspace.name) &&
      content.includes("Accept invitation"),
    `ordinary sign-in renders the workspace invitation (${landing.status})`,
  );
  const pending = await recipient.invitation.pending();
  assert(
    pending.length === 1 && pending[0].id === inviteId,
    "the signed-in account sees its open invitation",
  );
  assert(
    (await recipient.me()).activeWorkspaceId === null &&
      (await recipient.workspace.list()).length === 0,
    "viewing the invitation does not grant workspace access",
  );
  const accepted = await recipient.invitation.accept({ id: inviteId });
  assert(
    accepted.workspaceId === workspace.id && accepted.client === (destination === "/portal"),
    "explicit acceptance grants the invitation's membership",
  );
  assert((await recipient.invitation.pending()).length === 0, "the accepted invitation is gone");
  await expectLandingRedirect(cookie, destination);
  return cookie;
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

async function waitFor(messages: Array<string>, text: string, ms = 5000, from = 0) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (messages.slice(from).some((message) => message.includes(text))) {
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
await expectLandingRedirect(first, "/welcome");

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

if (TEST_JOBS) {
  const { membershipId } = await api.inbox.list();
  const store = openJobQueue(jobStoreFromEnv());
  try {
    const data = {
      workspaceId: workspace.id,
      membershipId,
      projectId: project.id,
      operationId: crypto.randomUUID(),
    };
    const id = await store.enqueueProjectCheck(data, new Date(Date.now() + 500));
    assert((await store.enqueueProjectCheck(data)) === id, "the job reused its operation ID");
    const deadline = Date.now() + 15_000;
    let completed = false;
    while (Date.now() < deadline) {
      const job = await store.queue.getJob(id);
      const state = await job?.getState();
      assert(state !== "failed", `project check job ${id} failed (${job?.failedReason})`);
      if (state === "completed") {
        // The worker may have completed the job while getState was reading Valkey.
        const result = await store.queue.getJob(id);
        assert(
          result?.returnvalue?.projectId === project.id,
          "worker checked the smoke test project",
        );
        assert(result.attemptsStarted === 1, "worker processed the duplicate enqueue once");
        completed = true;
        break;
      }
      await sleep(100);
    }
    assert(completed, `worker completed scheduled project check job ${id}`);
  } finally {
    await store.close();
  }
  step("the background worker completed a scheduled project check; the duplicate was deduplicated");
}

const deal = await api.deal.create({
  title: "Oro shop",
  companyId: oro.id,
  valueMinor: 1_500_000,
  currency: "USD",
  stageId: (await api.pipeline.get()).stages.find((one) => one.name === "Proposal sent")?.id,
});
assert(
  await waitFor(live.messages, deal.id),
  "the second session got a deal.changed event for the new deal",
);
assert(
  (await api.deal.list()).some((one) => one.id === deal.id && one.stage.name === "Proposal sent"),
  "the Pipeline shows the deal in its stage",
);
const won = await api.deal.win({
  id: deal.id,
  reason: "Smoke test",
  project: { mode: "create" },
});
assert(won.outcome === "won" && won.project !== null, "winning the deal started its project");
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

// Chat: invite a teammate by email, put them on the project, and talk.
const roles = await api.role.list();
const roleId = (key: string) => {
  const found = roles.find((one) => one.preset === key);
  assert(found !== undefined, `the workspace has the ${key} preset role`);
  return found.id;
};
const teammateEmail = `smoke-teammate-${Date.now()}@example.com`;
const teammateInvite = await api.invitation.create({
  email: teammateEmail,
  roleIds: [roleId("developer")],
});
const teammateCookie = await acceptAfterSignIn(
  teammateEmail,
  teammateInvite.id,
  workspace,
  "/inbox",
);
const teammate = apiFor(teammateCookie);
assert(
  (await teammate.me()).activeWorkspaceId === workspace.id,
  "accepting the invite made the workspace the teammate's active one",
);
const teammateId = (await teammate.inbox.list()).membershipId;
await api.project.addMember({ projectId: project.id, membershipId: teammateId });
step("invited a Developer, accepted after ordinary sign-in, and added them to the project");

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

const requesterEmail = `smoke-approval-${Date.now()}@example.com`;
const requesterAt = Date.now();
await api.invitation.create({
  email: requesterEmail,
  roleIds: [roleId("project_manager")],
});
const requester = apiFor(await acceptInvite(requesterEmail, requesterAt));
const staffApproval = await requester.approval.request({
  title: "Review the new brief",
  approverId: inbox.membershipId,
});
assert(
  await waitFor(live.messages, staffApproval.id),
  "the approval reached the approver's second session",
);
assert(
  (await otherDevice.inbox.list()).approvals.some((one) => one.id === staffApproval.id),
  "the pending approval is in the Inbox",
);
const beforeDecision = live.messages.length;
await api.approval.decide({ id: staffApproval.id, decision: "approved" });
assert(
  await waitFor(live.messages, staffApproval.id, 5000, beforeDecision),
  "the decision reached the approver's second session",
);
assert(
  !(await otherDevice.inbox.list()).approvals.some((one) => one.id === staffApproval.id),
  "the approved request left the Inbox",
);
step("an approval arrived and cleared in the approver's second session");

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

await teammate.channel.markRead({ id: internal.id, messageId: sent.id });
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

const clientEmail = `smoke-client-${Date.now()}@example.com`;
const clientInvite = await api.invitation.create({
  email: clientEmail,
  roleIds: [roleId("client_contributor")],
  companyId: oro.id,
});
const clientCookie = await acceptAfterSignIn(clientEmail, clientInvite.id, workspace, "/portal");
const client = apiFor(clientCookie);
const direct = await api.channel.openDirect({ memberIds: [teammateId] });
assert(
  (await teammate.channel.openDirect({ memberIds: [inbox.membershipId] })).id === direct.id,
  "both participants open the same Direct",
);
const parent = await api.message.send({ channelId: direct.id, body: "Private draft" });
const thread = { channelId: direct.id, parentId: parent.id };
const directReply = await teammate.message.sendFile({
  ...thread,
  body: "See the revision",
  mentionIds: [inbox.membershipId],
  file: new File(["draft"], "revision.txt", { type: "text/plain" }),
});
assert(
  await waitFor(live.messages, directReply.id),
  "the second session heard the Direct thread reply",
);
assert(
  (await api.message.list(thread)).messages.some((one) => one.id === directReply.id) &&
    (await api.message.list({ channelId: direct.id })).messages.every(
      (one) => one.id !== directReply.id,
    ),
  "the reply is visible in its thread and stays out of the Direct timeline",
);
assert(
  (await client.message.list(thread).then(
    () => "read",
    () => "refused",
  )) === "refused",
  "the portal client cannot read a team Direct thread",
);
step("Direct participants exchanged a private reply with an attachment and realtime delivery");
const clientMe = await client.me();
assert(
  clientMe.membership?.client === true && clientMe.membership.companyId === oro.id,
  "the client is a client member of Oro Coffee",
);
step("invited a client of Oro Coffee and accepted after ordinary sign-in");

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
const portalPath = `/portal/invoices/${draft.id}?workspaceId=${workspace.id}`;
const invoicePreview = await api.invoice.deliveryPreview({ id: draft.id });
assert(
  invoicePreview.recipients.join() === clientEmail && invoicePreview.portalPath === portalPath,
  "the draft names its client recipient and portal URL",
);
const review = {
  id: draft.id,
  reviewed: {
    companyId: oro.id,
    currency: draft.currency,
    totalMinor: draft.totalMinor,
    recipients: invoicePreview.recipients,
  },
};
async function waitForDelivery(status: "failed" | "sent") {
  for (let attempt = 0; attempt < 60; attempt++) {
    const page = await api.invoice.get({ id: draft.id });
    if (page.delivery?.status === status) {
      return page.delivery;
    }
    await sleep(250);
  }
  throw new Error(`Failed: invoice delivery did not reach ${status}`);
}

const invoiceSentAt = Date.now();
const invoiceLinkPattern = new RegExp(`https?://[^\\s]+/portal/invoices/${draft.id}\\?[^\\s]+`);
const restoreMail = TEST_JOBS && TEST_INVOICE_FAILURE ? await rejectInvoiceMail() : undefined;
const issued = await (async () => {
  try {
    const issued = await api.invoice.send(review);
    if (restoreMail) {
      const failed = await waitForDelivery("failed");
      assert(failed.canRetry, "the SMTP rejection can be retried");
      assert(
        (await linksInMail(clientEmail, invoiceSentAt, invoiceLinkPattern)).length === 0,
        "SMTP rejection kept the invoice email out of Mailpit",
      );
    }
    return issued;
  } finally {
    await restoreMail?.();
  }
})();
assert(issued.number !== null && issued.state === "sent", "sending gave the invoice a number");
if (restoreMail) {
  await api.invoice.retryDelivery({ id: draft.id });
  step("SMTP rejected the delivery, and the agency retried the published invoice");
}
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
step(
  "recorded a $1,000.00 payment: partly paid, figures updated live; the Developer heard nothing",
);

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

// Bringing them back: a new invite reactivates their own membership, with its history.
const againAt = Date.now();
const again = await api.invitation.create({ email: teammateEmail, roleIds: [roleId("developer")] });
assert(again.returning, "the invite says it brings a removed member back");
const backCookie = await acceptInvite(teammateEmail, againAt);
const back = apiFor(backCookie);
assert(
  (await back.inbox.list()).membershipId === teammateId,
  "the teammate is back in their own membership",
);
step("invited the teammate again: accepting brought back their own membership");

// The portal: a client of Oro Coffee, invited by email, sees only Oro's side.
const other = await api.company.create({ name: "Other Co" });
const otherProject = await api.project.create({ name: "Other site", companyId: other.id });
const otherInvoice = await api.invoice.create({
  companyId: other.id,
  currency: "USD",
  lines: [{ description: "Not Oro's", quantity: 1, unitPriceMinor: 1000 }],
});
await api.invoice.send({ id: otherInvoice.id });
const oroDraft = await api.invoice.create({
  companyId: oro.id,
  currency: "USD",
  lines: [{ description: "Still a draft", quantity: 1, unitPriceMinor: 1000 }],
});
const portal = await client.portal.home();
assert(portal.company?.id === oro.id, "the portal is Oro Coffee's");
assert(
  portal.invoices.map((one) => one.id).join() === draft.id &&
    portal.invoices[0].state === "partly_paid" &&
    portal.invoices[0].dueMinor === 170_000,
  "the portal shows Oro's one sent invoice, partly paid, and not its draft or Other Co's",
);
assert(
  portal.projects.some((one) => one.id === project.id && one.channelId === clientChannel.id) &&
    !portal.projects.some((one) => one.id === otherProject.id),
  "the portal shows Oro's projects with their client channels, not Other Co's",
);
assert(
  (await api.invoice.get({ id: draft.id })).firstViewedAt === null,
  "the portal home and agency views leave the first client view unset",
);
if (TEST_JOBS) {
  const delivered = await waitForDelivery("sent");
  assert(delivered.sentAt !== null, "the worker recorded the email delivery time");
  const emailLink = await linkInMail(clientEmail, invoiceSentAt, invoiceLinkPattern);
  assert(emailLink === new URL(portalPath, BASE_URL).href, "Mailpit got the reviewed portal URL");

  const anonymousInvoice = await fetch(emailLink, { redirect: "manual" });
  const handoff = new URL(anonymousInvoice.headers.get("location") ?? "/", BASE_URL);
  assert(
    anonymousInvoice.status >= 300 &&
      anonymousInvoice.status < 400 &&
      handoff.pathname === "/sign-in" &&
      handoff.searchParams.get("returnTo") === portalPath,
    "the emailed invoice takes a signed-out reader to sign-in with the invoice destination",
  );

  const outsiderInvitedAt = Date.now();
  const outsiderEmail = `smoke-other-client-${outsiderInvitedAt}@example.com`;
  await api.invitation.create({
    email: outsiderEmail,
    roleIds: [roleId("client_viewer")],
    companyId: other.id,
  });
  const outsiderCookie = await acceptInvite(outsiderEmail, outsiderInvitedAt);
  const refusedInvoice = await fetch(emailLink, { headers: { cookie: outsiderCookie } });
  assert(
    (await refusedInvoice.text()).includes("This invoice is not here"),
    "a client of another company sees the missing invoice state at the emailed URL",
  );
  assert(
    (await api.invoice.get({ id: draft.id })).firstViewedAt === null,
    "delivery, anonymous entry and another company do not record a first view",
  );

  const readerCookie = await signIn(clientEmail, handoff.searchParams.get("returnTo")!);
  const shownInvoice = await fetch(emailLink, { headers: { cookie: readerCookie } });
  assert(
    shownInvoice.ok && (await shownInvoice.text()).includes("Homepage design"),
    "the authorized client lands on the invoice after signing in",
  );
  const firstViewedAt = (await api.invoice.get({ id: draft.id })).firstViewedAt;
  assert(firstViewedAt !== null, "the authorized invoice page records the first view");
  await (await fetch(emailLink, { headers: { cookie: readerCookie } })).text();
  const viewedAgain = (await api.invoice.get({ id: draft.id })).firstViewedAt;
  assert(viewedAgain?.getTime() === firstViewedAt.getTime(), "reopening keeps the first view time");
  assert(
    (await linksInMail(clientEmail, invoiceSentAt, invoiceLinkPattern)).length === 1,
    "one invoice email reached Mailpit",
  );
  step("Mailpit received one invoice link, which led through sign-in to an authorized first view");
}
const printable = await client.portal.invoice({ id: draft.id });
assert(printable.lines.length === 2 && !("entries" in printable), "the client reads the invoice");
for (const [what, attempt] of [
  ["Other Co's invoice", () => client.portal.invoice({ id: otherInvoice.id })],
  ["Oro's draft", () => client.portal.invoice({ id: oroDraft.id })],
  ["Other Co's project", () => client.portal.project({ id: otherProject.id })],
  ["the internal channel", () => client.channel.get({ id: internal.id })],
  ["the Inbox", () => client.inbox.list()],
  ["the invoices", () => client.invoice.list({})],
] as const) {
  const outcome = await attempt().then(
    () => "allowed",
    () => "refused",
  );
  assert(outcome === "refused", `the client cannot reach ${what}`);
}
const clientChannels = (await client.channel.list()).channels;
assert(
  clientChannels.every((one) => one.kind === "client" && one.company?.id === oro.id) &&
    clientChannels.some((one) => one.id === clientChannel.id),
  "the client reads only Oro's client channels",
);
const members = await fetch(`${BASE_URL}/api/auth/organization/list-members`, {
  headers: { cookie: clientCookie },
});
assert(members.status === 403, `Better Auth will not list members to a client (${members.status})`);
const restInvoice = await fetch(`${BASE_URL}/api/v1/portal/invoices/${otherInvoice.id}`, {
  headers: { cookie: clientCookie },
});
assert(restInvoice.status === 404, `REST refuses Other Co's invoice too (${restInvoice.status})`);
step("the client sees only Oro's sent invoice and client channels; the rest is refused");

const clientLive = openSocket(clientCookie);
assert(await clientLive.opened, "the client's socket opened");
assert(await waitFor(clientLive.messages, '"ready"'), "the client's socket said ready");
const fromClient = await client.message.send({
  channelId: clientChannel.id,
  body: "Could you send a copy of the homepage artwork?",
});
assert(
  await waitFor(live.messages, fromClient.id),
  "the agency's socket heard the client's message live",
);
const agencySees = await api.message.list({ channelId: clientChannel.id });
assert(
  agencySees.messages.some((one) => one.id === fromClient.id),
  "the agency reads it in the client channel",
);
const secretTask = await api.task.create({ title: "Internal only", projectId: project.id });
const reply = await api.message.send({ channelId: clientChannel.id, body: "Thanks, Oro!" });
assert(await waitFor(clientLive.messages, reply.id), "the client heard the agency's reply live");
assert(
  !clientLive.messages.some((message) => message.includes(secretTask.id)),
  "the client's socket never heard about the task",
);
step("the client wrote in the client channel; the agency heard it live, and the client the reply");

await api.message.flagAsk({ id: fromClient.id });
assert(
  await waitFor(live.messages, '"message.askChanged"'),
  "the agency's socket hears that a client ask was flagged",
);
const openAsks = (await otherDevice.inbox.list()).clientAsks;
assert(
  openAsks.some((ask) => ask.messageId === fromClient.id),
  "the client ask is in the Inbox",
);
const taskFromAsk = await api.inbox.convertClientAsk({
  messageId: fromClient.id,
  title: "Send homepage artwork",
});
const converted = await otherDevice.task.get({ id: taskFromAsk.id });
assert(
  converted.sourceMessage?.id === fromClient.id &&
    converted.sourceMessage.channelId === clientChannel.id,
  "the task links back to the readable client message",
);
assert(
  !(await otherDevice.inbox.list()).clientAsks.some((ask) => ask.messageId === fromClient.id) &&
    !clientLive.messages.some((message) => message.includes('"message.askChanged"')),
  "conversion clears the ask from the Inbox and keeps staff events off the client socket",
);
step("the agency flagged a client ask live and converted it to a task linked to the message");

// Documents: an NDA drafted from a starter template, rendered by Typst on the server, sent, signed
// by the agency and by a client admin in the portal, then executed and locked.
await api.template.addStarters({ keys: ["nda"] });
const ndaTemplate = (await api.template.list()).templates.find((one) => one.key === "nda");
assert(ndaTemplate !== undefined, "the starter NDA was added");
await api.party.update({ id: oro.id, country: "GB", signatoryName: "Olive Oro" });
const nda = await api.document.create({
  templateVersionId: ndaTemplate.latestVersionId,
  companyId: oro.id,
  title: "NDA with Oro Coffee",
  fields: {
    "effective-date": new Date().toISOString().slice(0, 10),
    purpose: "discuss a new website",
    "governing-law": "England and Wales",
  },
});
assert(
  nda.checklist.some((one) => one.key === "dpa"),
  "a UK party's country checklist asks about a DPA",
);
const preview = await fetch(`${BASE_URL}${(await api.document.link({ id: nda.id })).path}`);
assert(
  preview.ok && preview.headers.get("content-type") === "application/pdf",
  `the draft renders to a PDF through a document link (${preview.status})`,
);
const sentNda = await api.document.send({ id: nda.id });
assert(sentNda.currentVersionId !== null, "sending supplied a frozen version");
const reviewComment = await api.document.comment({
  id: nda.id,
  body: "Check this clause",
  anchor: { kind: "page", versionId: sentNda.currentVersionId, page: 1 },
});
assert(reviewComment.anchor?.kind === "page", "the review comment kept its PDF page anchor");
assert(
  (await otherDevice.inbox.list()).signatures.some((one) => one.id === nda.id),
  "the agency's pending signature is in the second session's Inbox",
);
assert(
  (await client.portal.documents.list()).some((one) => one.id === nda.id),
  "the client sees the sent NDA in the portal",
);
const contributorSigns = await client.portal.documents
  .sign({
    id: nda.id,
    expectedVersionId: sentNda.currentVersionId,
    typedName: "Contributor",
    consent: true,
  })
  .then(
    () => "signed",
    () => "refused",
  );
assert(contributorSigns === "refused", "a client contributor may not sign it");
const signerEmail = `smoke-signer-${Date.now()}@example.com`;
const signerAt = Date.now();
await api.invitation.create({
  email: signerEmail,
  roleIds: [roleId("client_admin")],
  companyId: oro.id,
});
const signer = apiFor(await acceptInvite(signerEmail, signerAt));
if (TEST_JOBS) {
  const beforeReminder = Date.now();
  const reminder = await api.document.remind({ id: nda.id });
  assert(reminder.queued === 2, "the reminder queued the agency and eligible client signer");
  assert(
    (await linkInMail(
      signerEmail,
      beforeReminder,
      /https?:\/\/[^\s]+\/portal\/documents\/[^\s]+/,
    )) === `${BASE_URL}/portal/documents/${nda.id}?workspaceId=${workspace.id}`,
    "the worker sent the signer the scoped portal document link",
  );
  assert((await api.document.remind({ id: nda.id })).queued === 0, "repeat reminders deduplicate");
  const due = await api.document.create({
    templateVersionId: ndaTemplate.latestVersionId,
    companyId: oro.id,
    title: "NDA awaiting automatic expiry",
    fields: nda.values,
  });
  await api.document.update({
    id: due.id,
    expiresOn: new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10),
  });
  await api.document.send({ id: due.id });
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if ((await api.document.get({ id: due.id })).status === "expired") {
      break;
    }
    await sleep(250);
  }
  assert(
    (await api.document.get({ id: due.id })).events.some(
      (one) => one.type === "expired" && one.detail.automatic === true,
    ),
    "the worker expired the past-due document and kept an audit event",
  );
  step("the worker emailed a signing reminder and expired a past-due document");
}
await signer.portal.documents.pdf({ id: nda.id, versionId: sentNda.currentVersionId });
assert(
  (await api.document.get({ id: nda.id })).events.some(
    (one) => one.type === "viewed" && one.detail.version === sentNda.currentVersionId,
  ),
  "the signer opening the PDF recorded a version view",
);
await signer.portal.documents.sign({
  id: nda.id,
  expectedVersionId: sentNda.currentVersionId,
  typedName: "Olive Oro",
  consent: true,
});
assert(
  (await otherDevice.inbox.list()).signatures.some(
    (one) => one.id === nda.id && one.signers.signed === 1,
  ),
  "the agency's Inbox has the updated signature count",
);
const beforeAgencySignature = live.messages.length;
const executed = await api.document.sign({
  id: nda.id,
  expectedVersionId: sentNda.currentVersionId,
  typedName: "Smoke Owner",
  consent: true,
});
assert(executed.status === "executed" && executed.executedSha256 !== null, "the NDA is executed");
assert(
  await waitFor(live.messages, nda.id, 5000, beforeAgencySignature),
  "the agency's second session heard the signature",
);
assert(
  !(await otherDevice.inbox.list()).signatures.some((one) => one.id === nda.id),
  "the completed signature left the Inbox",
);
const lockedPdf = await fetch(
  `${BASE_URL}${(await signer.portal.documents.link({ id: nda.id })).path}`,
);
const digest = await crypto.subtle.digest("SHA-256", await lockedPdf.arrayBuffer());
assert(
  Buffer.from(digest).toString("hex") === executed.executedSha256,
  "the executed PDF the client downloads matches its locked hash",
);
step("an NDA rendered by Typst, signed in the portal and by the agency, executed and locked");

const trial = await api.report.statement({ kind: "trial" });
assert(
  trial.totals.find((one) => one.label === "Difference")?.minor === 0,
  "the trial balance balances",
);
const balance = await api.report.statement({ kind: "balance" });
assert(
  balance.totals.find((one) => one.label === "Difference")?.minor === 0,
  "the balance sheet balances",
);
const overview = await api.report.overview();
assert(overview.owedToUsMinor > 0, "the finance overview reads what clients owe");
const journal = await fetch(`${BASE_URL}/api/v1/exports/journal?format=ledger`, {
  headers: { cookie: first },
});
const journalText = await journal.text();
assert(journal.ok && journalText.includes("account Assets:"), "the journal exports for ledger-cli");
const pdf = await fetch(`${BASE_URL}/api/v1/exports/statements/pl?format=pdf`, {
  headers: { cookie: first },
});
assert(
  pdf.ok &&
    Buffer.from(await pdf.arrayBuffer())
      .subarray(0, 5)
      .toString() === "%PDF-",
  "the profit and loss exports as a PDF",
);
step("finance: statements balance, the overview reads the ledger, the journal and a PDF export");

// A named preview approval in the portal gates delivery of the video project.
const reel = await api.production.create({ name: "Oro launch reel", companyId: oro.id });
const reelPreview = await api.asset.upload({
  projectId: reel.projectId,
  file: new File([new Uint8Array([0, 0, 0, 24])], "preview.mp4", { type: "video/mp4" }),
});
const refusedDelivery = await api.production
  .setStage({ projectId: reel.projectId, stage: "delivered" })
  .then(
    () => "no error",
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );
assert(refusedDelivery.includes("approved preview"), "delivery waits for preview approval");
const asked = await api.approval.request({
  projectId: reel.projectId,
  kind: "preview",
  title: "Approve the launch reel preview",
  assetId: reelPreview.id,
  approverId: clientMe.membership?.id ?? "",
});
const approvalFile = await client.portal.approvals.file({ id: asked.id });
assert(approvalFile.size === 4, "the named approver can open the preview file");
const approved = await client.portal.approvals.decide({
  id: asked.id,
  decision: "approved",
  note: "Go ahead",
});
assert(approved.status === "approved" && approved.note === "Go ahead", "the approval is recorded");
await api.production.setStage({ projectId: reel.projectId, stage: "ready_for_delivery" });
await api.production.setStage({ projectId: reel.projectId, stage: "delivered" });
assert(
  (await api.production.get({ projectId: reel.projectId })).stage === "delivered",
  "the video project is delivered",
);
step(
  "production: the client opened and approved a preview in the portal, then the team delivered it",
);

// The same portal session narrows to one programme, including its existing socket.
const websiteProgramme = await api.programme.create({ companyId: oro.id, name: "Website" });
const campaignProgramme = await api.programme.create({ companyId: oro.id, name: "Campaign" });
const websiteChannel = await api.channel.createProgramme({ programmeId: websiteProgramme.id });
const campaignChannel = await api.channel.createProgramme({ programmeId: campaignProgramme.id });
const broadReply = await api.message.send({ channelId: websiteChannel.id, body: "Website update" });
assert(
  await waitFor(clientLive.messages, broadReply.id),
  "existing company-wide access includes the programme channel",
);
const disconnected = new Promise<number>((resolve) => {
  const timeout = setTimeout(() => resolve(0), 5000);
  clientLive.socket.addEventListener(
    "close",
    (event) => {
      clearTimeout(timeout);
      resolve(event.code);
    },
    { once: true },
  );
});
await api.programme.setMemberAccess({
  membershipId: clientMe.membership.id,
  programmeIds: [campaignProgramme.id],
});
assert(
  await waitFor(clientLive.messages, '"access.changed"'),
  "the old socket receives a scope-change signal",
);
assert((await disconnected) === 1008, "the old client socket closes for the scope change");
const narrowedLive = openSocket(clientCookie);
assert(
  (await narrowedLive.opened) && (await waitFor(narrowedLive.messages, '"ready"')),
  "the existing session can reconnect with its narrower access",
);
const outsideScope = await api.message.send({ channelId: websiteChannel.id, body: "Website only" });
const withinScope = await api.message.send({
  channelId: campaignChannel.id,
  body: "Campaign update",
});
assert(
  await waitFor(narrowedLive.messages, withinScope.id),
  "the new socket receives the granted programme's messages",
);
assert(
  !(await waitFor(narrowedLive.messages, outsideScope.id, 250)),
  "the new socket receives nothing from the removed programme",
);
const accessibleChannels = new Set(
  (await client.channel.list()).channels.map((channel) => channel.id),
);
assert(
  accessibleChannels.has(campaignChannel.id) && !accessibleChannels.has(websiteChannel.id),
  "the same portal session lists only its granted programme channel",
);
step("programme grants close an existing portal socket and narrow chat after reconnecting");

narrowedLive.socket.close();
live.socket.close();
process.stdout.write("Smoke test passed\n");
