// Fills a dev workspace with thousands of made-up records, so the interface can be tried at scale.
// Everything goes through the API (the router, in process), as the workspace's owner and the
// made-up team members it adds, so every rule the app keeps is kept here too. Names, companies and
// amounts are invented; people's addresses are on example.com.
//
//   vpx packages/api/scripts/fill.ts --owner you@example.com [--workspace <id>] [--scale 1]
//
// It writes to the database named by --database (default basewyse_demo), never to the usual dev
// database, so first copy the dev database into it if the pretend data should build on real data:
//   docker exec basewysecom-postgres-1 psql -U basewyse -d postgres -c "create database basewyse_demo"
//   docker exec basewysecom-postgres-1 sh -c 'pg_dump -U basewyse basewyse | psql -q -U basewyse -d basewyse_demo'
// Then run the app on it with docker-compose.demo.yml. Connection settings come from
// apps/app/.env.local (or the file DEV_ENV names), as the API tests read them.
import { existsSync } from "node:fs";
import { parseArgs } from "node:util";

import { createAuth } from "@basewyse/auth";
import { createDatabase } from "@basewyse/db";
import { minorDigitsOf } from "@basewyse/db/currencies";
import { membership, membershipRole, role } from "@basewyse/db/schema";
import { createRouterClient } from "@orpc/server";
import { and, eq, inArray } from "drizzle-orm";
import { Redis } from "ioredis";

import { localFileStore, router, valkeyAccessCache } from "../src/index.ts";

const { values: args } = parseArgs({
  options: {
    owner: { type: "string" },
    workspace: { type: "string" },
    database: { type: "string", default: "basewyse_demo" },
    scale: { type: "string", default: "1" },
    seed: { type: "string", default: "42" },
  },
});
if (!args.owner) {
  throw new Error("Say whose workspace to fill: --owner <their sign-in email>.");
}
const SCALE = Number(args.scale);
if (!(SCALE > 0 && SCALE <= 20)) {
  throw new Error("--scale is a number from 0.1 to 20.");
}

const devEnv =
  process.env.DEV_ENV ?? new URL("../../../apps/app/.env.local", import.meta.url).pathname;
if (existsSync(devEnv)) {
  process.loadEnvFile(devEnv);
}
if (!process.env.DATABASE_URL || !process.env.REDIS_URL) {
  throw new Error(
    "Needs DATABASE_URL and REDIS_URL, from apps/app/.env.local or the file DEV_ENV names.",
  );
}
const target = new URL(process.env.DATABASE_URL);
const usual = target.pathname.slice(1);
if (args.database === usual) {
  throw new Error(`Refusing to fill ${usual}, the usual dev database. Copy it into another first.`);
}
target.pathname = `/${args.database}`;

const database = createDatabase(target.toString());
const redis = new Redis(process.env.REDIS_URL);
const accessCache = valkeyAccessCache(redis);
const files = localFileStore(`${process.env.TMPDIR ?? "/tmp"}/basewyse-fill-files`);
const auth = createAuth({
  db: database.db,
  redis,
  baseURL: "http://localhost:3000",
  secret: process.env.BETTER_AUTH_SECRET ?? "fill-only-secret-that-is-long-enough-for-better-auth",
  sendMagicLink: async () => {},
});

// ---------------------------------------------------------------------------------------------
// Repeatable randomness

let state = Number(args.seed) >>> 0 || 1;
function random() {
  // mulberry32
  state = (state + 0x6d_2b_79_f5) >>> 0;
  let t = state;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
}
const int = (min: number, max: number) => min + Math.floor(random() * (max - min + 1));
const pick = <T>(list: ReadonlyArray<T>): T => list[Math.floor(random() * list.length)];
const chance = (p: number) => random() < p;
const some = <T>(list: ReadonlyArray<T>, n: number) =>
  [...list].sort(() => random() - 0.5).slice(0, Math.min(n, list.length));
const n = (base: number) => Math.max(1, Math.round(base * SCALE));

const DAY = 86_400_000;
const today = new Date();
const iso = (date: Date) => date.toISOString().slice(0, 10);
const daysFrom = (date: Date, days: number) => new Date(date.getTime() + days * DAY);

// ---------------------------------------------------------------------------------------------
// Made-up words

const FIRST = [
  "Amara",
  "Bilal",
  "Chen",
  "Dana",
  "Elif",
  "Farid",
  "Greta",
  "Hana",
  "Ivo",
  "Jonas",
  "Kiran",
  "Leila",
  "Mateo",
  "Nadia",
  "Omar",
  "Priya",
  "Quinn",
  "Rafael",
  "Sana",
  "Tomas",
  "Uma",
  "Viktor",
  "Wen",
  "Yusuf",
  "Zara",
  "Aiko",
  "Bruno",
  "Clara",
  "Dev",
  "Esra",
  "Felix",
  "Gul",
  "Hugo",
  "Ines",
];
const LAST = [
  "Abbasi",
  "Berg",
  "Castillo",
  "Dimitrov",
  "Eriksen",
  "Fofana",
  "Gill",
  "Haddad",
  "Ivanova",
  "Jensen",
  "Khan",
  "Lindqvist",
  "Moreau",
  "Nakamura",
  "Okafor",
  "Petrov",
  "Qureshi",
  "Rossi",
  "Saeed",
  "Tanaka",
  "Ueda",
  "Vasquez",
  "Weber",
  "Xu",
  "Yilmaz",
  "Zielinski",
];
const COMPANY_A = [
  "Amber",
  "Blue",
  "Cedar",
  "Delta",
  "Ember",
  "Fable",
  "Granite",
  "Harbor",
  "Iris",
  "Juniper",
  "Kestrel",
  "Lumen",
  "Maple",
  "North",
  "Orchid",
  "Pine",
  "Quartz",
  "River",
  "Saffron",
  "Tidal",
  "Umber",
  "Velvet",
  "Willow",
  "Zenith",
  "Copper",
  "Silver",
  "Bright",
  "Lantern",
  "Summit",
  "Atlas",
];
const COMPANY_B = [
  "Foods",
  "Labs",
  "Health",
  "Studios",
  "Logistics",
  "Fitness",
  "Coffee",
  "Realty",
  "Apparel",
  "Dental",
  "Travel",
  "Energy",
  "Robotics",
  "Bakery",
  "Motors",
  "Media",
  "Clinic",
  "Outdoors",
  "Learning",
  "Finance",
  "Interiors",
  "Pets",
  "Games",
  "Skincare",
  "Hotels",
];
const COMPANY_C = ["", "", "", " Co", " Group", " Ltd", " Inc", " GmbH", " & Sons", " Collective"];
const PROJECT_KIND = [
  "Website rebuild",
  "Mobile app",
  "Brand refresh",
  "Spring campaign reels",
  "Product launch video",
  "Landing pages",
  "Checkout redesign",
  "Social media retainer",
  "Podcast edits",
  "Explainer video",
  "Shopify store",
  "Booking system",
  "Customer portal",
  "SEO sprint",
  "Monthly content",
  "Investor deck",
  "Onboarding emails",
  "Analytics dashboard",
  "Event promo",
  "App store assets",
];
const TASK_VERB = [
  "Draft",
  "Review",
  "Fix",
  "Design",
  "Write",
  "Edit",
  "Set up",
  "Test",
  "Ship",
  "Plan",
  "Record",
  "Export",
  "Update",
  "Research",
  "Prepare",
  "Polish",
  "Migrate",
  "Present",
];
const TASK_THING = [
  "homepage hero",
  "pricing page",
  "login flow",
  "storyboard",
  "voice-over script",
  "colour grade",
  "thumbnail set",
  "9:16 cut",
  "brand guidelines",
  "contact form",
  "analytics events",
  "release notes",
  "client feedback round",
  "payment webhook",
  "staging deploy",
  "content calendar",
  "caption files",
  "icon set",
  "onboarding screens",
  "privacy policy",
  "sitemap",
  "music licence",
  "push notifications",
  "product photos",
  "case study",
  "API docs",
  "search page",
  "invoice email",
];
const MESSAGE = [
  "Pushed the latest version to staging, can someone take a look?",
  "Client asked if we can move the launch a week earlier.",
  "Uploaded the new cut. Feedback welcome before 5pm.",
  "Who has the login for the analytics account?",
  "Waiting on the client for the final copy.",
  "Looks great, just a couple of small notes on the second screen.",
  "Can we jump on a quick call about the scope?",
  "Invoice for last month went out this morning.",
  "Heads up: the font licence renews next week.",
  "The client loved the first draft!",
  "Blocked until we get the brand assets.",
  "I'll take the mobile layout today.",
  "Moved the deadline to Friday after talking to the client.",
  "Can someone review my PR when you get a minute?",
  "Thanks all, great work this week.",
  "The export failed again, retrying with lower bitrate.",
  "Meeting notes are in the doc.",
  "They want two more variants for the ad.",
];
const VENDORS = [
  "Figma",
  "Adobe",
  "Google Workspace",
  "Notion",
  "Hetzner",
  "Vercel",
  "Slack",
  "GitHub",
  "Envato",
  "Epidemic Sound",
  "Zoom",
  "Canva",
  "Office supplies",
  "Taxi",
  "Coworking day pass",
  "Lunch with client",
  "Internet",
  "Electricity",
  "Domain renewal",
  "Stock footage",
];
const LOST = ["Price", "Went with another agency", "No budget this year", "Timing", "No reply"];

const person = () => `${pick(FIRST)} ${pick(LAST)}`;
const companyName = () => `${pick(COMPANY_A)} ${pick(COMPANY_B)}${pick(COMPANY_C)}`;

// A one-pixel PNG: expenses need a receipt file.
const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);
const receipt = () => new File([PNG], "receipt.png", { type: "image/png" });

// ---------------------------------------------------------------------------------------------
// Calls, counted

const made: Record<string, number> = {};
const failed: Record<string, { count: number; first: string }> = {};
async function attempt<T>(label: string, call: () => Promise<T>): Promise<T | undefined> {
  try {
    const result = await call();
    made[label] = (made[label] ?? 0) + 1;
    return result;
  } catch (error) {
    const entry = (failed[label] ??= {
      count: 0,
      first: error instanceof Error ? error.message : String(error),
    });
    entry.count++;
    return undefined;
  }
}
const say = (line: string) => process.stdout.write(`${line}\n`);

/** Runs `work` over `items`, a few at a time. */
async function each<T>(items: ReadonlyArray<T>, work: (item: T, index: number) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (next < items.length) {
        const index = next++;
        await work(items[index], index);
      }
    }),
  );
}

function clientFor(headers: Headers) {
  return createRouterClient(router, {
    context: {
      headers,
      auth,
      database,
      realtime: { publish: async () => {} },
      mail: { sendInvitation: async () => {}, sendInvoiceReminder: async () => {} },
      limiter: { allow: async () => true },
      accessCache,
      files,
    },
  });
}
type Api = ReturnType<typeof clientFor>;

// ---------------------------------------------------------------------------------------------
// The owner, and the workspace

const ctx = await auth.$context;
const ownerUser = await ctx.internalAdapter.findUserByEmail(args.owner);
if (!ownerUser) {
  throw new Error(`Nobody signs in as ${args.owner} in ${args.database}.`);
}
const ownerSession = await ctx.internalAdapter.createSession(ownerUser.user.id);
const owner = clientFor(new Headers({ authorization: `Bearer ${ownerSession.token}` }));

let workspaceId = args.workspace;
if (!workspaceId) {
  // The owner's busiest workspace.
  let best = -1;
  for (const ws of await owner.workspace.list()) {
    await owner.workspace.setActive({ workspaceId: ws.id });
    const projects = (await attempt("probe", () => owner.project.list())) ?? [];
    if (projects.length > best) {
      best = projects.length;
      workspaceId = ws.id;
    }
  }
}
if (!workspaceId) {
  throw new Error(`${args.owner} is in no workspace.`);
}
await owner.workspace.setActive({ workspaceId });
say(`Filling workspace ${workspaceId} in ${args.database}, scale ${SCALE}.`);

// ---------------------------------------------------------------------------------------------
// Team members

const TEAM: Array<[string, number]> = [
  ["developer", 8],
  ["designer", 3],
  ["editor", 3],
  ["project_manager", 3],
  ["account_manager", 2],
  ["sales_rep", 4],
  ["sales_lead", 1],
  ["bookkeeper", 1],
];
type Member = { id: string; api: Api; preset: string; name: string };
const team: Array<Member> = [];
for (const [preset, count] of TEAM) {
  for (let i = 0; i < Math.max(1, Math.round(count * Math.min(SCALE, 3))); i++) {
    const name = person();
    const user = await ctx.internalAdapter.createUser(
      {
        email: `${name.toLowerCase().replaceAll(/\W+/g, ".")}.${crypto.randomUUID().slice(0, 6)}@example.com`,
        name,
        emailVerified: true,
      },
      { method: "magic-link" },
    );
    const [row] = await database.db
      .insert(membership)
      .values({ workspaceId, userId: user.id, client: false, companyId: null })
      .returning({ id: membership.id });
    const roles = await database.db
      .select({ id: role.id, client: role.client })
      .from(role)
      .where(and(eq(role.workspaceId, workspaceId), inArray(role.preset, [preset])));
    await database.db.delete(membershipRole).where(eq(membershipRole.membershipId, row.id));
    await database.db.insert(membershipRole).values(
      roles.map((one) => ({
        workspaceId,
        membershipId: row.id,
        roleId: one.id,
        client: one.client,
      })),
    );
    const session = await ctx.internalAdapter.createSession(user.id);
    const headers = new Headers({ authorization: `Bearer ${session.token}` });
    await auth.api.setActiveOrganization({ body: { organizationId: workspaceId }, headers });
    team.push({ id: row.id, api: clientFor(headers), preset, name });
    made.member = (made.member ?? 0) + 1;
  }
}
await accessCache.forget(workspaceId);
const doers = team.filter((one) => ["developer", "designer", "editor"].includes(one.preset));
const managers = team.filter((one) => ["project_manager", "account_manager"].includes(one.preset));
const reps = team.filter((one) => ["sales_rep", "sales_lead"].includes(one.preset));
say(`- ${team.length} team members`);

// ---------------------------------------------------------------------------------------------
// Companies: a few big clients with dozens of projects, a long tail of small ones

const companies: Array<{ id: string; projects: number }> = [];
await each(Array.from({ length: n(150) }), async (_, index) => {
  const company = await attempt("company", () => owner.company.create({ name: companyName() }));
  if (!company) {
    return;
  }
  const projects = index < n(5) ? int(25, 50) : index < n(40) ? int(1, 6) : chance(0.4) ? 1 : 0;
  companies.push({ id: company.id, projects });
  await attempt("party", () =>
    owner.party.update({
      id: company.id,
      kind: "client",
      individual: chance(0.1),
      country: pick(["US", "GB", "DE", "AE", "PK", "CA", "AU", "NL"]),
      email: `hello@${company.name.toLowerCase().replaceAll(/[^a-z]+/g, "")}.example.com`,
      website: `https://${company.name.toLowerCase().replaceAll(/[^a-z]+/g, "")}.example.com`,
      signatoryName: person(),
    }),
  );
});
say(`- ${companies.length} companies`);

// ---------------------------------------------------------------------------------------------
// Projects, people on them, tasks

type Project = { id: string; companyId: string | null; people: Array<Member> };
const projects: Array<Project> = [];
const plan = companies.flatMap((company) =>
  Array.from({ length: company.projects }, () => company.id as string | null),
);
for (let i = 0; i < n(15); i++) {
  plan.push(null);
} // internal projects
await each(plan, async (companyId) => {
  const name = `${pick(PROJECT_KIND)}${chance(0.5) ? ` ${int(2024, 2027)}` : ""}`;
  const made_ = await attempt("project", () => owner.project.create({ name, companyId }));
  if (!made_) {
    return;
  }
  const people = [...some(doers, int(1, 4)), ...some(managers, 1)];
  for (const member of people) {
    await attempt("project member", () =>
      owner.project.addMember({
        projectId: made_.id,
        membershipId: member.id,
        role: managers.includes(member) ? "manager" : "contributor",
      }),
    );
  }
  const status = chance(0.55) ? "active" : chance(0.6) ? "done" : "on_hold";
  if (status !== "active") {
    await attempt("project status", () => owner.project.update({ id: made_.id, status }));
  }
  projects.push({ id: made_.id, companyId, people });
});
say(`- ${projects.length} projects`);

const taskJobs = projects.flatMap((project) => Array.from({ length: int(4, 26) }, () => project));
await each(taskJobs, async (project) => {
  const author = chance(0.5) ? owner : pick(project.people).api;
  const assignees = chance(0.12)
    ? []
    : some(project.people, chance(0.8) ? 1 : 2).map((one) => one.id);
  const reviewer = chance(0.35) ? pick(project.people).id : null;
  const dueOn = chance(0.7) ? iso(daysFrom(today, int(-60, 45))) : null;
  const task = await attempt("task", () =>
    author.task.create({
      title: `${pick(TASK_VERB)} ${pick(TASK_THING)}`,
      projectId: project.id,
      assigneeIds: assignees,
      reviewerId: reviewer,
      dueOn,
    }),
  );
  if (!task) {
    return;
  }
  const roll = random();
  const status =
    roll < 0.35 ? "done" : roll < 0.55 ? "doing" : roll < 0.65 && reviewer ? "in_review" : null;
  if (status) {
    await attempt("task status", () => owner.task.setStatus({ id: task.id, status }));
  }
  if (project.companyId && chance(0.2)) {
    await attempt("task shown to client", () =>
      owner.task.update({ id: task.id, clientVisible: true }),
    );
  }
});
// Tasks on people, with no project.
await each(Array.from({ length: n(150) }), async () => {
  const member = pick([...team]);
  await attempt("task", () =>
    member.api.task.create({
      title: `${pick(TASK_VERB)} ${pick(TASK_THING)}`,
      dueOn: chance(0.5) ? iso(daysFrom(today, int(-20, 30))) : null,
    }),
  );
});
say(`- ${made.task ?? 0} tasks`);

// ---------------------------------------------------------------------------------------------
// Sales: sources, lost reasons, leads, deals, touches

const pipeline = await owner.pipeline.get();
const open = pipeline.stages.filter((stage) => stage.kind === "open");
// Early stages wait longer for a touch than late ones before a deal goes stale.
await attempt("stage staleness", () =>
  owner.pipeline.saveStages({
    open: open.map((stage) => ({
      id: stage.id,
      name: stage.name,
      probability: stage.probability,
      staleDays: stage.probability < 15 ? 21 : stage.probability < 50 ? 14 : 7,
    })),
  }),
);
const existingReasons = pipeline.lostReasons.map((one) => ({ id: one.id, name: one.name }));
await attempt("lost reasons", () =>
  owner.pipeline.saveLostReasons({
    reasons: [
      ...existingReasons,
      ...LOST.flatMap((name) =>
        existingReasons.some((one) => one.name === name) ? [] : [{ name }],
      ),
    ],
  }),
);
const reasons = (await owner.pipeline.get()).lostReasons;
const sources = (await owner.source.list()).sources.map((one) => one.id);
const settings = await owner.sales.settings();
const checkKeys = settings.qualificationChecks.map((one) => one.key);

const touch = (api: Api, on: { leadId: string } | { dealId: string }) =>
  attempt("touch", () =>
    api.outreach.log({
      ...on,
      channel: pick(["email", "linkedin", "platform", "social", "call", "meeting"] as const),
      direction: chance(0.7) ? "out" : "in",
      happenedAt: daysFrom(today, -int(0, 200)),
      note: chance(0.5)
        ? pick(["Sent intro", "Followed up", "They replied", "Booked a call", "Sent proposal"])
        : undefined,
    }),
  );

await each(Array.from({ length: n(1200) }), async () => {
  const rep = pick(reps);
  const lead = await attempt("lead", () =>
    rep.api.lead.create({
      name: companyName(),
      contactName: person(),
      website: `https://${pick(COMPANY_A).toLowerCase()}${int(1, 999)}.example.com`,
      country: pick(["US", "GB", "DE", "AE", "PK", "CA"]),
      sourceId: sources.length ? pick(sources) : null,
      description: chance(0.4)
        ? "Found through their job post. Needs a new site and launch video."
        : undefined,
    }),
  );
  if (!lead) {
    return;
  }
  for (let i = int(0, 3); i > 0; i--) {
    await touch(rep.api, { leadId: lead.id });
  }
  const roll = random();
  if (roll < 0.25 && checkKeys.length) {
    await attempt("lead check", () =>
      rep.api.lead.check({
        id: lead.id,
        checks: Object.fromEntries(checkKeys.map((key: string) => [key, true])),
      }),
    );
    await attempt("lead convert", () =>
      owner.lead.convert({
        id: lead.id,
        valueMinor: int(5, 300) * 10_000,
        currency: "USD",
        stageId: pick(open).id,
        expectedCloseOn: iso(daysFrom(today, int(-30, 120))),
      }),
    );
  } else if (roll < 0.45) {
    await attempt("lead disqualify", () =>
      rep.api.lead.disqualify({
        id: lead.id,
        reason: pick(["Not a fit", "No budget", "Unreachable"]),
      }),
    );
  }
});

const NEXT_STEPS = [
  "Send the revised quote",
  "Book a call with their marketing lead",
  "Follow up on the proposal",
  "Share two case studies",
  "Send the contract for signature",
  "Ask who else decides",
  "Walk them through the timeline",
];
/** Most deals have a next step, most of those a day for it, some already past. */
const nextStep = () =>
  chance(0.7)
    ? {
        nextStep: pick(NEXT_STEPS),
        nextStepOn: chance(0.8) ? iso(daysFrom(today, int(-7, 21))) : null,
      }
    : {};

/** Days left in this week after today, the week running Monday to Sunday. */
const weekLeft = 6 - ((today.getDay() + 6) % 7);
/**
 * The owner's own deals: nearly all have a next step, spread over overdue, this week and later,
 * so My next steps has something in each.
 */
const ownerNextStep = () => {
  if (!chance(0.85)) {
    return {};
  }
  const roll = random();
  const day =
    roll < 0.3
      ? int(-14, -1)
      : roll < 0.6
        ? int(0, weekLeft)
        : roll < 0.9
          ? int(weekLeft + 1, weekLeft + 35)
          : null;
  return {
    nextStep: pick(NEXT_STEPS),
    nextStepOn: day === null ? null : iso(daysFrom(today, day)),
  };
};
// The owner sells too: about 2 in 5 of these deals, which comes to a fifth or so of open deals
// once the converted leads (all the reps') are counted.
const [ownerMember] = await database.db
  .select({ id: membership.id })
  .from(membership)
  .where(and(eq(membership.workspaceId, workspaceId), eq(membership.userId, ownerUser.user.id)));

await each(Array.from({ length: n(450) }), async () => {
  const mine = ownerMember && chance(0.4) ? ownerMember : null;
  const ownerId = mine ? mine.id : pick(reps).id;
  const company = pick(companies);
  const deal = await attempt("deal", () =>
    owner.deal.create({
      title: pick(PROJECT_KIND),
      companyId: company.id,
      valueMinor: int(5, 400) * 10_000,
      currency: "USD",
      ownerId,
      stageId: pick(open).id,
      sourceId: sources.length ? pick(sources) : undefined,
      expectedCloseOn: iso(daysFrom(today, int(-45, 150))),
      ...(mine ? ownerNextStep() : nextStep()),
    }),
  );
  if (!deal) {
    return;
  }
  for (let i = int(0, 4); i > 0; i--) {
    await touch(owner, { dealId: deal.id });
  }
  const roll = random();
  if (roll < 0.2) {
    await attempt("deal win", () => owner.deal.win({ id: deal.id, reason: "Signed" }));
  } else if (roll < 0.4 && reasons.length) {
    await attempt("deal lose", () =>
      owner.deal.lose({ id: deal.id, lostReasonId: pick(reasons).id }),
    );
  }
});
say(`- ${made.lead ?? 0} leads, ${made.deal ?? 0} deals, ${made.touch ?? 0} touches`);

// ---------------------------------------------------------------------------------------------
// Chat

for (const name of ["design", "dev", "sales", "random", "studio", "announcements"]) {
  await attempt("channel", () =>
    owner.channel.create({ name, memberIds: team.map((one) => one.id) }),
  );
}
const channels = (await owner.channel.list()).channels.filter((one) => one.kind === "general");
const chatProjects = some(projects, n(120));
const projectChannels: Array<{ id: string; people: Array<Member> }> = [];
await each(chatProjects, async (project) => {
  const got = await attempt("project read", () => owner.project.get({ id: project.id }));
  for (const channel of got?.channels ?? []) {
    projectChannels.push({ id: channel.id, people: project.people });
  }
});
/** Posts as `api`, joining the channel first if they are not in it yet. */
const post = (api: Api, channelId: string) =>
  attempt("message", async () => {
    try {
      return await api.message.send({ channelId, body: pick(MESSAGE) });
    } catch {
      await api.channel.join({ id: channelId });
      return api.message.send({ channelId, body: pick(MESSAGE) });
    }
  });
await each(Array.from({ length: n(6000) }), async () => {
  if (chance(0.6) && projectChannels.length) {
    const channel = pick(projectChannels);
    const sender = chance(0.3) ? undefined : pick(channel.people);
    await post(sender?.api ?? owner, channel.id);
  } else if (channels.length) {
    const channel = pick(channels);
    await post(chance(0.3) ? owner : pick(team).api, channel.id);
  }
});
say(`- ${made.message ?? 0} messages`);

// ---------------------------------------------------------------------------------------------
// Money: rates, invoices and payments, expenses, bills, subscriptions

const base = (await owner.finance.settings()).baseCurrency;
const lastClosed = ((await attempt("periods", () => owner.period.list())) ?? [])
  .filter((one) => one.closed)
  .map((one) => one.month)
  .sort()
  .at(-1);
// Post only after the last closed month, and at most 7 months back.
const earliest = new Date(
  Math.max(
    lastClosed ? new Date(`${lastClosed.slice(0, 7)}-01T00:00:00Z`).getTime() + 32 * DAY : 0,
    today.getTime() - 210 * DAY,
  ),
);
earliest.setUTCDate(1);
const span = Math.max(1, Math.floor((today.getTime() - earliest.getTime()) / DAY));
// What one unit of each currency is worth in US dollars, roughly. A rate is how much of the base
// currency one unit buys, so each is divided by the base's own worth: with a USD base EUR is about
// 1.08, with a PKR base about 302.
const USD_WORTH = new Map<string, number>([
  ["USD", 1],
  ["EUR", 1.08],
  ["GBP", 1.27],
  ["AED", 0.2723],
  ["SAR", 0.2667],
  ["CAD", 0.73],
  ["AUD", 0.66],
  ["INR", 0.012],
  ["PKR", 0.0036],
]);
const baseWorth = USD_WORTH.get(base);
// Foreign currencies only when the base is one the table knows; otherwise everything is in base.
const FOREIGN = baseWorth ? ["USD", "EUR", "GBP", "AED"].filter((one) => one !== base) : [];
/** Whole units of `currency` worth about `usd` US dollars, in its minor units. */
function worth(usd: number, currency: string) {
  const units = Math.max(1, Math.round(usd / (USD_WORTH.get(currency) ?? baseWorth ?? 1)));
  return units * 10 ** minorDigitsOf(currency);
}
for (const currency of FOREIGN) {
  for (let day = 0; day <= span; day += 7) {
    const rate = String(
      Number(
        (
          ((USD_WORTH.get(currency) ?? 1) / (baseWorth ?? 1)) *
          (0.98 + random() * 0.04)
        ).toPrecision(6),
      ),
    );
    await attempt("fx rate", () =>
      owner.fx.set({ currency, on: iso(daysFrom(earliest, day)), rate, source: "made up" }),
    );
  }
}
const pastDay = () => daysFrom(earliest, int(0, span));

const billed = projects.filter((one) => one.companyId);
await each(Array.from({ length: n(700) }), async () => {
  const project = pick(billed);
  const currency = FOREIGN.length && chance(0.3) ? pick(FOREIGN) : base;
  const issued = pastDay();
  const invoice = await attempt("invoice", () =>
    owner.invoice.create({
      companyId: project.companyId!,
      projectId: project.id,
      currency,
      issuedOn: iso(issued),
      dueOn: iso(daysFrom(issued, pick([7, 14, 30]))),
      // About $1,100 an invoice: a small agency's few hundred thousand over the months filled.
      lines: Array.from({ length: int(1, 3) }, () => ({
        description: `${pick(TASK_VERB)} ${pick(TASK_THING)}`,
        quantity: int(1, 4),
        unitPriceMinor: worth(int(4, 40) * 10, currency),
      })),
    }),
  );
  if (!invoice || chance(0.08)) {
    return;
  } // some drafts stay drafts
  const sent = await attempt("invoice send", () =>
    owner.invoice.send({
      id: invoice.id,
      issuedOn: iso(issued),
      dueOn: iso(daysFrom(issued, pick([7, 14, 30]))),
    }),
  );
  if (!sent) {
    return;
  }
  const total =
    (sent as { totalMinor?: number }).totalMinor ??
    (invoice as { totalMinor?: number }).totalMinor ??
    0;
  const roll = random();
  if (roll < 0.6 && total > 0) {
    const receivedOn = iso(
      new Date(Math.min(today.getTime(), issued.getTime() + int(3, 60) * DAY)),
    );
    const amountMinor = chance(0.85) ? total : Math.floor(total * 0.5);
    await attempt("payment", () =>
      owner.payment.record({
        invoiceId: invoice.id,
        amountMinor,
        receivedOn,
        method: chance(0.8) ? "bank_transfer" : "stripe",
      }),
    );
  } else if (roll < 0.63) {
    await attempt("invoice void", () =>
      owner.invoice.void({ id: invoice.id, reason: "Raised by mistake" }),
    );
  }
});
say(`- ${made.invoice ?? 0} invoices, ${made.payment ?? 0} payments`);

const accounts = (await owner.ledger.accounts.list()) as Array<{
  id: string;
  kind: string;
  archived: boolean;
  receiptRequired: boolean;
  memberId: string | null;
}>;
const expenseAccounts = accounts.filter(
  (one) => one.kind === "expense" && !one.archived && !one.memberId,
);
await each(Array.from({ length: n(250) }), async () => {
  const claimant = pick(team);
  const claim = await attempt("expense", () =>
    claimant.api.expense.submit({
      spentOn: iso(pastDay()),
      vendor: pick(VENDORS),
      description: "",
      currency: base,
      totalMinor: worth(int(2, 80) * 5, base),
      paidBy: { memberId: claimant.id },
      receipt: receipt(),
    }),
  );
  if (!claim) {
    return;
  }
  const roll = random();
  if (roll < 0.6 && expenseAccounts.length) {
    await attempt("expense approve", () =>
      owner.expense.approve({ id: claim.id, accountId: pick(expenseAccounts).id }),
    );
  } else if (roll < 0.7) {
    await attempt("expense reject", () =>
      owner.expense.reject({ id: claim.id, reason: "No receipt detail" }),
    );
  }
});
const billAccounts = expenseAccounts.filter((one) => !one.receiptRequired);
await each(Array.from({ length: n(150) }), async () => {
  if (!billAccounts.length) {
    return;
  }
  const issued = pastDay();
  const bill = await attempt("bill", () =>
    owner.bill.create({
      vendor: pick(VENDORS),
      issuedOn: iso(issued),
      dueOn: iso(daysFrom(issued, 30)),
      currency: base,
      totalMinor: worth(int(5, 150) * 10, base),
      accountId: pick(billAccounts).id,
    }),
  );
  if (bill && chance(0.6)) {
    await attempt("bill pay", () =>
      owner.bill.pay({
        id: bill.id,
        paidOn: iso(new Date(Math.min(today.getTime(), issued.getTime() + 20 * DAY))),
      }),
    );
  }
});
for (const vendor of some(VENDORS, n(15))) {
  await attempt("subscription", () =>
    owner.subscription.save({
      vendor,
      currency: base,
      amountMinor: worth(int(5, 200), base),
      cadence: chance(0.8) ? "monthly" : "yearly",
      nextOn: iso(daysFrom(today, int(1, 28))),
    }),
  );
}
say(
  `- ${made.expense ?? 0} expenses, ${made.bill ?? 0} bills, ${made.subscription ?? 0} subscriptions`,
);

// ---------------------------------------------------------------------------------------------

await accessCache.forget(workspaceId);
say("\nMade:");
for (const [label, count] of Object.entries(made).sort(([a], [b]) => a.localeCompare(b))) {
  say(`  ${label}: ${count}`);
}
if (Object.keys(failed).length) {
  say("\nRefused (count, first reason):");
  for (const [label, { count, first }] of Object.entries(failed).sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    say(`  ${label}: ${count}, ${first}`);
  }
}
await ctx.internalAdapter.deleteSession(ownerSession.token).catch(() => {});
await database.close();
redis.disconnect();
