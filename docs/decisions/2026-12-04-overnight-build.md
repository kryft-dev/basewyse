# Decisions from the overnight build, 2026-12-04

Basewyse's first working version was built overnight on 3–4 December 2026 by Claude subagents, one step at a time, on the `walking-skeleton` branch. They made every decision below without the founders, and Hammad reviewed them all on the morning of 4 December. The review is at the top; the original log follows.

## Review outcome (Hammad, 2026-12-04)

Everything in the log is kept, except where listed here.

### Replaced: roles

The fixed workspace roles (owner, admin, staff, client) are to be replaced by role-based access control with named roles that match how small agencies are actually organised. Predefined roles such as CEO, COO, CFO, Finance, Sales, Developer and Editor come with permissions preselected, and a workspace can edit them or add its own. The design is still to be written; until then every decision below that mentions admin or staff describes the current code, not the target.

The Money tab grows into its own ledger dashboard, and the Pipeline into a sales dashboard. Both are to be designed from how Kryft itself runs.

### Changes to build

1. **Base currency.** Entries keep balancing in their own currency (decision 56), and a workspace also gets a base currency, with totals converted at a stored rate. ADR 0001 is to be amended again to match.
2. **Email invoices when they're sent**, with a link to the portal (changes 84).
3. **Clients pay online** from the portal. Needs a payment provider such as Stripe.
4. **Tasks visible to clients**: the agency can mark a task as visible in the portal.
5. **Task due dates**, with overdue tasks in the Inbox.
6. **Task numbers** per workspace, like #142.
7. **Reviewer role** on tasks, as the glossary describes: a task in review goes to its reviewer's Inbox.
8. **Overdue deals in the phone's Inbox** too (changes 44).
9. **Direct messages** in chat.
10. **Threads** in chat.
11. **File attachments** in chat. Needs S3-compatible storage, which logos then move to as well (changes 65).
12. **Dark mode** on phone and web (changes 17).
13. **Assign tasks from the phone.**
14. **Staff see the workspace branding** too, not only clients (changes 76).
15. **Confirm before sending an invoice** on the phone (changes 77).
16. **A ready-made Docker image** published for self-hosters, built by CI.

### Kept as built

Money access limited to the people who handle money, invoice numbering and void rules, the append-only ledger, staff seeing only their own projects and deals, project roles and statuses, the client portal's scope, members' emails, fixed deal stages, deal and task rules, channels and message rules, sign-in, rate limits, refusing workspace deletion, invites, soft member removal, database roles, the self-hosting setup, the API docs page, the phone layout and look (plus the changes above), and the web design details.

## The original log

## Step 1: server and web skeleton (commits cebf941..50a4690)

Made by the builder:

1. Task statuses follow the glossary: to_do, doing, in_review, done. One assignee for now.
2. RLS enforced through a restricted DB role `basewyse_app` (the docker Postgres user is a superuser and would skip RLS). New workspace tables need a grant.
3. Sessions and one-time tokens live only in Valkey (ADR 0010), no DB tables for them.
4. Magic-link email opens our own page first, so mail scanners can't burn the one-time token.
5. REST at `/api/v1`, reference at `/api/v1/docs`.
6. Rate limits per client IP; `TRUST_PROXY=true` behind a reverse proxy.
7. Unbuilt nav items show greyed out with "Soon".
8. Geist self-hosted, not Google Fonts.
9. esbuild install script denied in pnpm (`allowBuilds: esbuild: false`).

Made by me, answering the builder's questions: 10. Orange buttons get ink text (#141416, about 6:1 contrast) instead of white (3.3:1, fails WCAG). Keeps the brand orange. 11. Web below 768px gets a compact top bar with a menu (workspace, sign out), not a hidden sidebar. 12. Mailpit moves to the dev-only compose file; production compose has no Mailpit. 13. Multiple assignees and "Waiting on others" come with Projects (step 4), following the glossary.

## Step 2: Android app (commits 97463d1..af2eeda)

14. Android doesn't use native tabs (they'd look Material, which ADR 0013 rejects): custom floating glass tab bar with an orange round + button. iOS keeps native tabs.
15. iOS glass via `expo-glass-effect`, solid fill when Reduce Transparency is on; Android's "High contrast text" setting used as the equivalent.
16. Android blur only on Android 12+; older Android gets a translucent fill.
17. Phone app is light mode only for now.
18. Phone header shows the b symbol alone, no wordmark.
19. Selected tab label uses a darker orange (#C2361A) for readable contrast.
20. New task and Profile open as overlay sheets with an opaque card.
21. Web dev server listens on 127.0.0.1 (emulator reaches it at 10.0.2.2:3000).
    Unverified: iOS (typecheck only), Android 12+ blur, real emailed link opening the app, release builds (need https).

## Step 3: review (commits af2eeda..48d7607), 8 problems fixed, none critical

Fixed: spoofable client IP behind a proxy (high); no origin check on cookie writes; WebSocket origin check, plus closing sockets after sign-out/removal; client-role members could touch tasks; magic links capped per email; magic-link tokens stored hashed; API docs page sandboxed; realtime failure no longer causes duplicate tasks.
Made by the reviewer: 22. Allowed browser origins: `BETTER_AUTH_URL` or the request's own host; a missing Origin is allowed (phone app, scripts). 23. Client-role members are blocked from all task procedures; staff can complete any task in their workspace. 24. Magic links: max 5 per email address per 15 minutes. 25. API docs page sandboxed rather than removed or self-hosted.
Made by me on the reviewer's open items: 26. The app will connect to Postgres as a non-superuser role (done in step 4), and refuse to start with the example `BETTER_AUTH_SECRET`. 27. Member list privacy for clients and app/universal links for the phone wait until the client portal (step 8).

## Step 4: Projects (commits 14b0dd0..e231d61)

Action on existing installs: `.env` needs `APP_DATABASE_PASSWORD` (letters and digits, e.g. `openssl rand -hex 32`). 28. Owners and admins see everything and are the only ones who add companies and start projects; the creator becomes project manager. 29. Staff see only projects they're on. Project roles: manager runs it, contributor works tasks, viewer only looks. 30. A task with no project is visible to its creator, assignees, owners and admins. Assignees can always complete their own tasks. Tasks can only be assigned to people who can see the project. 31. Project status: active / on hold / done (added to the glossary). 32. New task defaults to the caller unless assignees are given; an empty list means open to anyone. Project-page tasks start open to anyone. 33. Waiting on others = open tasks I created, assigned to others, not to me. My work counts assignees only. 34. DB roles: app connects as `basewyse_server` (no superuser/BYPASSRLS), switching to `basewyse_app` for workspace data; migrations run in a one-off `migrate` compose service with the owner role. 35. Production refuses to start with an unset or example `BETTER_AUTH_SECRET`. 36. Not built yet: per-workspace task numbers, reviewer role, assign picker on the phone (Claim and Done only). 37. Demo data "Harbor Studio" (example.com addresses) seeded in the dev database volume.
Unverified: iOS; Neon needs CREATEROLE for the owner role.

## Step 5: Pipeline (commits 23e3deb..1e015cb)

38. Stages are a fixed set from the glossary: lead, contacted, proposal, won, lost. Won/lost only through "win"/"lose"; moving a lost deal back reopens it; a won deal with a project can't be moved or lost.
39. Owners and admins run every deal. Staff see and work only deals they own, add deals only for existing companies, can't reassign. Clients see nothing.
40. Only owners and admins start or link the project from a won deal. Staff can win without a project; an owner/admin starts it later.
41. A project started from a won deal is named after the deal (editable); the winner and the deal owner become managers. Linking only to the same company's projects, deal owner added as contributor.
42. The free-text field is "description", not "notes" (glossary avoids "note"). Added Stage and Deal owner to the glossary.
43. Money stored as minor units plus currency (default USD); totals per currency, never converted.
44. Phone: Pipeline lives in the profile menu next to Projects, keeping the four approved tabs. Overdue deals show in the Inbox on web only.
    Unverified: real mouse drag on the web, iOS, move/lose taps on the phone (API tests cover them).

## Step 6: Chat (commits 767ce9c..dd2c4a9)

45. Each project gets an internal channel, plus a client channel if it has a company. Every workspace gets a #general channel.
46. Public channels: all staff can read, join to post. Private: only members (owners and admins included only if members).
47. Project channels: project members (viewers too, and they can post) plus owners and admins.
48. Clients fully blocked from chat for now, behind one switch, until the portal.
49. Realtime chat events carry ids only and go only to people who can read the channel. Typing indicator max once per 2 s, not echoed to the typist.
50. Mentions of the author or of people who can't read the channel are dropped silently.
51. Delete blanks the message and removes its mentions; only authors edit or delete their own messages.
52. Unread counts start from when you joined; sending marks the channel read for you.
53. Not built: direct messages, threads.
    Known problem: removing a member who wrote messages, tasks or deals is blocked by the database. I decided: memberships are removed softly (kept for history, ADR 0002), fixed in step 7.
    Unverified: iOS; phone edit/delete and typing on device; scrolling back through history in the UI.

## Step 7: Money (commits 804c9c5..10674ce)

54. Only owners and admins see money; staff and clients see none (the Money link is hidden for them).
55. Invoice states stored: draft, sent, void (glossary word "sent", not "issued"). Partly paid, paid and overdue are derived from the ledger. Numbers INV-0001 are given on send, never to drafts. Default due date 14 days.
56. No tax yet (glossary doesn't cover it). No currency conversion; every entry balances per currency. ADR 0001 and the glossary (Ledger, Base currency) were amended accordingly. Please check this amendment.
57. Ledger accounts open when first needed: one Receivable per company, Sales, Bank, Cash. Cash payments to Cash, others to Bank.
58. A payment can't exceed what's owed. Ledger, payments and sent invoices are append-only, enforced by database triggers. Void: drafts (post nothing) and sent invoices with no payments (reversing entry); paid-into invoices can't be voided.
59. Member removal is soft: access and sockets cut at once, history keeps their name. You can't remove yourself; only owners remove owners. Removed people come off projects, channels and open tasks; deals they own stay with them.
    Not built: creating/sending invoices on the phone (web only), PDF files (browser print instead), emailing invoices, re-adding a removed member.

## Step 8: Client portal and invites (commits 4368393..915a054)

60. Basewyse's own invites instead of Better Auth's (those don't know companies or re-adding). Better Auth's invitation endpoints, organization update and role changes into/out of client are refused.
61. Invite links work once, for 7 days, accepted only on a button press (mail scanners can't use them). Resend makes a new link; a new invite to the same address replaces the pending one.
62. Only admin, staff and client can be invited, not owner. Inviting a removed member's email reactivates their old membership with the new role.
63. Clients see only invoices that have a number (sent, or voided after sending), never drafts, and never raw ledger entries.
64. Clients' sockets get only events addressed to them (their projects, sent invoices, client-channel chat).
65. Workspace logo: an https URL or an upload up to ~250 KB stored in the workspace row until file storage exists. Accent colour must keep dark button text at 4.5:1 contrast.
66. Phone: a client is detected from the workspace role and gets a portal app (Projects, Invoices, Chat).
    Not done: phone print opens the browser without a session; phone doesn't apply the workspace accent or logo; print button stays Basewyse orange.

## Step 9: full review after step 8 (commits 05a3d58..2f0897f), 7 problems fixed

Fixed: clients or removed members could list the agency's member emails via a workspace slug (medium); no limit on invite emails, an open spam relay (medium; now 5 per address per hour, 50 per workspace per hour); invites outlived a removed or demoted sender (low-med); typing events could flood the database; huge invoice amounts overflowed; lines could be added to an already-posted ledger entry; Better Auth's update-user/create-workspace skipped our input checks.
Made by the reviewer: 67. Staff may see all members' emails (an existing test says so); the conflicting code comment gets corrected. 68. Invites whose sender was demoted show as pending but can't be accepted until resent.
Made by me on the reviewer's open questions (built in step 10): 69. Deleting a workspace is refused for now (it would wipe the books). A proper "export, then delete" flow comes later. 70. Row-level security also limits staff, not only clients: no money tables, and only projects/deals they're on. Defence in depth behind the API checks. 71. A per-user rate limit on API calls (generous, e.g. 300 per minute, stricter on message sends). 72. Small fixes: due date before issue date returns 400; a removed member no longer sees the workspace name; invoice list gets paging and the money summary stops summing the whole ledger every call.

## Step 10: hardening and phone gaps (commits 38eec51..062d5d1)

Done: workspace deletion refused; staff limited by row-level security too; API rate limits (300/min per member, 120/min per address before sign-in, 30/min chat messages, 60/min deal/invoice/payment writes); due-before-issue gives 400; removed members don't see the workspace; invoice list pages; money totals read a maintained monthly balance table; phone shows workspace branding to clients; phone printing through a 5-minute signed link; owners/admins create and send invoices on the phone. 73. Staff can also see a project where they have a task or own a linked deal (matches the API). 74. Print links last 5 minutes and aren't single-use (reloads work); access is rechecked on each open; staff can't make them. 75. Web invoice list dropped per-tab counts; the phone shows the newest 100 per filter. 76. Branding is shown only to client members, as on the web. 77. Phone new invoice: same 8 currencies as the web, due in 7/14/30 days instead of a date picker, issued today, sent without a confirmation step.
Found: on the emulator, signing in through the emailed link in Chrome hung on "Signing you in…" (the direct app link works). Investigated in step 11.

## Step 11: phone sign-in fix (commit 6518bd3)

Cause: the emulator's 2019 Chrome can't run the page's JavaScript, and the page did all its work in JavaScript; Android Chrome may also block a jump into an app that no tap started. 78. The sign-in link page now always shows an "Open the Basewyse app" button (Android uses an intent:// link that falls back to "Get the Basewyse app first" if it isn't installed). On a computer it says "Open this link on your phone" and offers web sign-in instead. Web links still sign in automatically, with a Continue button after 4 s that works without JavaScript.
Unverified: whether a current Chrome on a real phone opens the app without the tap (the button covers it), iOS.

## Step 12: fresh self-host test (commits 17cdab2..64ddbeb)

Whole agency flow works from a fresh clone following the README. Fixed: pick-one menus stayed open, so the first click on submit did nothing; opening the app at a different address than `BETTER_AUTH_URL` gave a wrong "could not send the email" message; `docker compose up` without `--build` silently kept old code (README now says `--build`, adds Upgrade, Put it online and Backup sections; backup/restore tested); `APP_PORT`, SMTP errors and Neon notes documented.
Decided by me, built in step 13: 79. Compose builds the image every time (`pull_policy: build`) and a Neon profile runs without the bundled Postgres. 80. "Send invoice" is renamed or explained so nobody expects an email; `SMTP_FROM` becomes required in production. 81. A short "Get the phone app" note for self-hosters (no store build yet).

## Step 13: self-host tidy-up (commits 6420d00..51eb944)

82. Compose always builds the current code (`pull_policy: build`); docs say plain `docker compose up -d`.
83. Neon or any external Postgres: an override file `docker-compose.external-postgres.yml` (not a profile), so the bundled Postgres never starts.
84. "Send invoice" keeps its name; the UI and docs now say it numbers the invoice and shows it in the portal, and no email is sent yet.
85. Production refuses to start without a real `SMTP_FROM` (example.com addresses refused); dev compose uses `basewyse@localhost`. Existing installs on the example sender will stop after upgrading, with a message saying what to set.
86. README gains "Get the phone app".
    Note: a subagent's `docker compose config` printed the local dev `.env` values (including `BETTER_AUTH_SECRET`) into its own session output. Not committed or sent anywhere. Rotate it if that `.env` is ever used outside dev.
