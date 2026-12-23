# Basewyse

The app a small software agency runs itself on: the work, the conversations, the clients, the money, and a portal where clients see their side of it. One glossary for the whole app until the code has real module boundaries.

## Language

### Access

**Workspace**:
One company using the app. The tenant. Everything else belongs to exactly one workspace.
_Avoid_: company, org, tenant, team (when meaning the tenant)

**User**:
The sign-in identity behind a person. Global, one per email address. Appears in code, never on screen.
_Avoid_: account, profile, login

**Membership**:
A user inside a workspace, with their roles. Every "who did it" in the app points at a membership.

**Remove** (a member):
Ending someone's membership. They lose all access at once, but the membership stays, so everything they did keeps their name.
_Avoid_: delete (a member), kick, deactivate

**Member**:
Anyone with a membership, whichever role they hold. Clients are members too.
_Avoid_: user (on screen), teammate, seat

**Permission**:
One thing a member may do, named `area.action[.scope]`, such as `deal.view.own` or `invoice.send`. Scopes are own, project, company and all; a wider one includes the narrower ones.
_Avoid_: right, privilege, access level

**Role**:
A named set of permissions in one workspace, such as CEO, Bookkeeper or Developer. A member can hold several; what they may do is everything any of them allows, with no deny rules.
_Avoid_: group, profile, title

**Preset role**:
One of the roles every workspace starts with. Its permissions can be changed, and put back as they came.
_Avoid_: default role, template role

**Client role**:
A role for client members, holding only portal permissions: Client viewer, Client contributor, Client admin, Agency partner.
_Avoid_: portal role, guest role

**Owner**:
A flag on a membership, not a role: an owner may do everything. A workspace always has at least one.
_Avoid_: admin, superuser

**Team member**:
A member who is not a client: someone who does the agency's work, whatever their roles.
_Avoid_: staff (no longer a role), employee, internal user

**Client member**:
A member who sees the portal only, on behalf of one company, with client roles.
_Avoid_: client user, customer login

**People**:
The word on screen for members and contacts alike.
_Avoid_: users

**Sign up**:
Creating a new workspace and becoming its first owner. Anyone can do it.
_Avoid_: register, onboarding, create account (an account is created on sign in too)

**Invite**:
A link an existing member sends that brings someone into their workspace with one or more roles. Following it signs the person in, creating their user if needed. Team members with the invite permissions send them: to team members with team roles, and to clients as client members of one company with client roles. A link works once and for seven days; resending makes a new one. Inviting a removed member brings back their own membership.
_Avoid_: invitation email, add user, seat

**Sign in**:
Proving who you are, by whichever method the app offers. Nothing about the method is special.
_Avoid_: log in, login, authenticate

**Session**:
A signed-in device. Thirty days, sliding. "Sign out everywhere" ends all of them.

**Waitlist entry**:
An email address left on the landing page before sign up opens, remembered so its owner gets the early bird discount at sign up.
_Avoid_: lead (a deal stage), subscriber, signup

### Clients

**Company**:
An organisation in the CRM. The only thing the word company ever means.
_Avoid_: client (as an entity), customer, account, org

**Client**:
A state a company is in once it has a won deal or a project. Not a separate thing.
_Avoid_: customer

**Contact**:
A reusable record for a person at one company in a workspace, with a name and optional email, title and phone. A contact can be selected for a lead, an invite or a draft signer. An invite grants portal access when the recipient accepts it and becomes a client member. Archiving a contact takes it out of selection while keeping its history.
_Avoid_: person (in code), stakeholder

**Deal**:
Work being pursued with a company. Moves through the workspace's stages to won or lost. It is won when its SOW or contract is signed, or by hand; winning it offers to create the project. Each job an agency partner sends is its own deal under that agency. Numbered per workspace, D-1, D-2, …, as tasks are #1, #2.
_Avoid_: opportunity, lead (a lead comes before the deal), sale

**Next step**:
What happens next to move a deal along, in a few words, with an optional day. "My next steps" lists your own open deals by that day.
_Avoid_: task (a next step is not a task), follow-up

**Stage**:
Where a deal is on the pipeline. Each workspace edits its open stages and how likely a deal in each is to be won (by default researched, contacted, replied, call booked, proposal sent, contract sent); won and lost are fixed and close it. A lost deal says why. Each open stage also says how many days a deal may go untouched there before it is going stale (14 unless set).
_Avoid_: status (statuses belong to tasks), step, phase

**Lost reason**:
One of the workspace's list of reasons deals are lost, so they can be counted. A lost deal gives one, words, or both.
_Avoid_: loss code, close reason

**Source**:
Where a lead or deal came from: a platform such as Upwork, hand-written outreach, the warm network, a referral, or an agency partner (which names its agency's company). An editable list.
_Avoid_: channel (channels are for chat), origin, lead source

**Lead**:
Someone the agency might work for, kept apart from deals until they qualify. Only details they share in public. A rep works it; converting it makes its deal.
_Avoid_: prospect, contact (contacts are people at a company), opportunity

**Qualification check**:
One thing a lead must pass before it becomes a deal, as the workspace words it, such as "reachable in writing".
_Avoid_: criterion, score

**Outreach log**:
Every touch with a lead or deal: who, by which channel (email, LinkedIn DM, platform message, call…), which way, when, and proof. Append-only, since commission is attributed from it; a mistake is put right by a correcting touch. Nothing in Basewyse sends outreach: people write it.
_Avoid_: activity (activities are the app's own history), sequence, campaign

**Touch**:
One entry in the outreach log.
_Avoid_: interaction, contact attempt

**Lead brief**:
What an AI agent found out about a lead, with drafts for the rep to write from, landing in the rep's Inbox. The workspace takes a set number a day.
_Avoid_: research note, AI summary

**Funnel**:
How many deals reached each stage, and the share that went on to the next.
_Avoid_: conversion report

**Forecast**:
Gross revenue received this year plus the open deals expected to close this year, each weighted by its stage's probability, read against the revenue target.
_Avoid_: projection, pipeline value

**Deal owner**:
The member pursuing a deal. Never a client. Some roles see only the deals they own, others see them all.
_Avoid_: salesperson, rep, assignee (assignees belong to tasks)

**Pipeline**:
The board of deals by stage, the Board on the sales dashboard.
_Avoid_: sales board

**Sales dashboard**:
Sales in the app, which replaced the Pipeline tab: overview and forecast, the board, leads, the outreach log, commission and setup.
_Avoid_: CRM

**Portal**:
The client-facing half of the app: their projects, milestones, the client channel, shared files, invoices, documents to see and sign, approvals asked of them, and the tasks shown to them. Never other tasks, internal chat, or the ledger.
_Avoid_: client dashboard, client area

**Branding**:
The workspace's name, logo and accent colour, which the portal and invite pages wear instead of Basewyse's. The accent must keep dark text readable on it.
_Avoid_: theme, skin, white-label (that is the paid edition's fuller version)

### Work

**Project**:
The spine of the work. Tasks, channels, milestones, files, invoices, and documents hang off it.

**Project status**:
Where a project is: active, on hold, or done.
_Avoid_: stage (stages belong to deals), phase, state

**Internal project**:
A project with no company. The workspace's own work.

**Project role**:
What a member can do on one project: manager, contributor, or viewer. Clients never hold one; their access comes from their company.
_Avoid_: project member (as a role name)

**Milestone**:
What the client sees instead of tasks. A named chunk of a project that can be done and can be billed.
_Avoid_: phase, sprint, epic, deliverable

**Task**:
A piece of work on a person, a project, or both. Numbered per workspace (#142), so it keeps its number when it moves. It may have a due day, past which, while open, it is overdue and comes first in the Inbox.
_Avoid_: ticket, todo, issue (an issue is the GitHub thing), card

**Shown to the client** (task):
A task on a client's project the agency marks for the portal, where the client sees its number, title, status and due day, never who is on it.
_Avoid_: public task, client task, shared task

**Subtask**:
A step of a task: a task with a parent task, on its parent's project. One level deep.
_Avoid_: checklist item

**Status**:
Where a task is on the board: backlog, to do, doing, in review, done, won't do. Done and won't do close a task. Backlog is not yet planned: it stays in My work but out of Needs you.
_Avoid_: state, column, stage (stages belong to deals)

**Priority**:
How much a task matters: low, normal, high, or urgent. Normal unless set. The Inbox puts urgent first.
_Avoid_: severity, importance

**Assignee**:
A member a task is on. A task can have several or none.
_Avoid_: owner (of a task), assigned user

**Reviewer**:
The member who checks a task in review. A task in review waits in its reviewer's Inbox; they finish it or send it back.
_Avoid_: approver (approvers decide approvals)

**Open to anyone**:
A task with no assignee. Anyone in the workspace who can see it may claim it.
_Avoid_: pool, unassigned, backlog, up for grabs

**Claim**:
Taking an open-to-anyone task onto yourself.
_Avoid_: pick up, self-assign

**My work**:
Every task a member is an assignee or reviewer on and has not finished.
_Avoid_: my tasks, assigned to me

**Board**:
Tasks or deals as columns of status or stage. The main way to look at either.
_Avoid_: kanban

**Time entry**:
Minutes a member logged against a task or a project on a day. Feeds hourly pay and project cost.
_Avoid_: timesheet, timer (a timer is only the control that creates one), log

### Production

**Production**:
A project that makes media: its format, brief, deliverables and stage. The project stays the spine, with its people, tasks, channels and invoices.
_Avoid_: job, video project, shoot

**Production stage**:
Where a production is: brief, script, storyboard, assets, preview, approval, ready for delivery, delivered. Delivery waits for an approved preview from the named approver.
_Avoid_: status (statuses belong to tasks), phase, step

**Format**:
What kind of piece a production makes: reel, edit, promo, product, episode, clip, or other.
_Avoid_: type, template

**Deliverable**:
One output a production delivers: a name, an aspect ratio, a resolution and a file name pattern, such as a 9:16 reel at 1080×1920.
_Avoid_: variant (in the UI), output, export, milestone (milestones are billable chunks)

**Brand kit**:
A company's colours, fonts, logo and do and don't rules, shown on every production for it and given to AI agents.
_Avoid_: style guide, brand book, branding (branding is the workspace's own look in the portal)

**Asset**:
A file a production uses or makes, kept in the file store with its source, licence, expiry and credit. One with no production is in the shared library.
_Avoid_: media, upload, file (as the general word)

**Shared library**:
The workspace's assets that belong to no production: music, sound effects, fonts, stock footage, each with its licence.
_Avoid_: stock, media library

**NDA project**:
A project under a non-disclosure agreement: its assets are seen only by the people on it, whatever else they may see.
_Avoid_: private project, confidential

**Archived render run**:
Historical evidence from the retired integration, linked to existing production assets, preview approvals and posted project costs.
_Avoid_: job, build

**Project cost**:
Money spent on a project and posted to the ledger. Previously posted costs continue to count towards the project's margin.
_Avoid_: expense (expenses are claimed by members), overhead

**Pass-through**:
A cost billed on to the client at its original amount. Margin shows it apart, and the revenue target leaves it out.
_Avoid_: rebill, recharge, disbursement

**Margin** (project):
Income from a project's invoices less its historical project costs, pass-through costs and approved expenses, in the base currency.
_Avoid_: profit (profit is the whole agency's), markup

**Approval**:
A request for one named member's yes or no, kept as a record: a client approving a preview in the portal, or a team member approving an internal step. Never inferred from chat, never an AI agent's to give, and decided once.
_Avoid_: sign-off, review (reviews are flags on documents), consent

**Approver**:
The one member an approval names to decide it.
_Avoid_: reviewer (reviewers check tasks), signer

### Conversation

**Channel**:
A place people talk. Every project has two: internal, and with the client. General channels anyone can join. Directs between any set of people.
_Avoid_: room, thread (a thread is inside a channel), chat (as a noun for one channel)

**General channel**:
A channel of the workspace with no project. Public ones anyone who does the work can read and join; private ones only their members see.
_Avoid_: team channel, room

**Client channel**:
The project channel the client's people are in. Marked on screen so nobody forgets who is reading.
_Avoid_: shared channel, external channel

**Direct**:
A channel between a chosen set of people with no project.
_Avoid_: DM, private message, group chat

**Message**:
One post in a channel.

**Client ask**:
A message in a client channel that a team member flags for follow-up. It waits in the Inbox of the team members who can read that channel. A team member can dismiss it for the team or convert it once to an internal task with a link to the original message.

**Unread**:
Messages in a channel someone reads that came after the last time they read it, not counting their own.

**Thread**:
Replies under one message.

**Mention**:
Naming a member in a message or comment. Puts an inbox item in front of them, which waits in Needs you until they read past it.
_Avoid_: tag, ping

**Comment**:
Discussion on something that is not a channel: a task, a deal, a company, an invoice, a document, an expense.
_Avoid_: note, message (messages live in channels), reply

### Money

**Invoice**:
A request for payment sent to a company, optionally for one of its projects. Numbered per workspace when it is sent, with no gaps. Moves forward only: draft, sent, partly paid, paid, or void.

**Partly paid**:
A sent invoice with some payments against it and something still owed. Read from the ledger, never stored.
_Avoid_: partial, part-paid

**Overdue** (invoice):
A sent invoice, not fully paid, past its due date. Puts it in Needs you for the members who see every invoice.
_Avoid_: late, past due
_Avoid_: bill

**Void**:
Cancelling a draft or sent invoice. A sent invoice is never edited; it is voided and cloned.
_Avoid_: delete, cancel

**Payment**:
Money in against an invoice, by Stripe or bank transfer. Partial payments are fine. Its amount is the gross the client paid; its route says what happened on the way.
_Avoid_: transaction, receipt

**Payment route**:
The way a payment's money took from the client to a bank, cash or wallet account: the gross, then each leg in order, then the net that landed. Fees and FX are added up by route, to see which way of getting paid costs least.
_Avoid_: channel, rail

**Leg** (of a payment route):
One step on the way: a platform fee, a withdrawal fee, a conversion into another currency at its rate, a transfer fee, or tax the client withheld. Each fee or withholding posts to its own account.
_Avoid_: deduction, charge

**Gross revenue**:
What clients paid, before any fee or tax withheld: what revenue targets count.
_Avoid_: turnover, sales

**Net receipts**:
What actually landed in the agency's accounts from a payment, in base: what commission is worked out on.
_Avoid_: take-home, net revenue

**Expense**:
Money spent on the workspace's behalf, claimed with its receipt and optionally on a project. Someone other than the claimant approves it, which posts it to the ledger.
_Avoid_: cost, purchase, bill

**Paid by** (expense):
Whose money paid for an expense: one of the workspace's bank, cash or card accounts, or a member's own. A member who paid is owed it (`Liabilities:Due to:<them>`) until it is reimbursed.
_Avoid_: payer, spender

**Vendor bill**:
A bill a vendor sent the workspace: owed to them from the day it is recorded until it is paid, with any tax withheld from them.
_Avoid_: invoice (invoices go out), payable

**Subscription**:
A cost that comes back monthly, quarterly or yearly: kept for the forecast and the expenses page, not posted on its own.
_Avoid_: recurring, plan

**Ledger**:
The double-entry record under every invoice, payment, expense, and payout. Each line keeps its own currency and amount, and its value in the base currency beside it. Every journal entry balances in base, and one in a single currency also balances in it.
_Avoid_: books, accounting, general ledger

**Account**:
A line in the chart of accounts: asset, liability, equity, income, or expense, named by a colon path such as `Expenses:Hosting`. The chart starts from a template and is edited by people with `ledger.accounts.manage`; an account is archived, never deleted. A sensitive account (partner capital, draws) shows only to members with `ledger.view.equity`.
_Avoid_: category, bucket

**Receipt**:
The source document behind a journal entry or an expense: a vendor's invoice, a bank's confirmation. Stored with its SHA-256. An account may require one, and then nothing posts to it without one.
_Avoid_: attachment, proof, voucher

**Closed month**:
A month of the ledger locked with a hash of its entries: nothing more posts dated in it. Reopening it needs `period.reopen` (owners) and a reason, and both are kept.
_Avoid_: locked period, finalised month

**Customer advance**:
An invoice paid ahead of the work. A workspace books advances as income when sent, or as a liability until the work is delivered and the advance is recognised.
_Avoid_: deposit, prepayment

**Journal entry**:
One balanced posting to the ledger, with a code numbered per month (`JE-2026-12-001`), a memo, a payee and its receipts. Never edited; a wrong one is reversed by a new one.
_Avoid_: transaction, adjustment (an adjustment is an entry with no source)

**Bank statement row**:
One imported bank, cash, card or wallet transaction, attached to its ledger account and kept in the original currency.

**Reconciliation**:
Matching a bank statement row to one or more journal lines on its account and in its currency. The signed allocations add up to the statement amount, and a line can be allocated in parts. A match records how the bank evidence ties to the ledger.

**Tax pack**:
One country's tax rules as data: withholding rates by what is paid for and the payee's filer status, taxes on fees, the cash-payment limit, when withholding is deposited, and the tax calendar. Pakistan's ships first. Never tax advice: the agency checks the rates and can always enter what was actually withheld.
_Avoid_: tax engine, tax rules (in code)

**Filer status**:
Whether a party is on its tax authority's active taxpayer list. Public, and it sets the rate withheld from them; unknown is treated as a non-filer.
_Avoid_: ATL status, tax status

**Pay rule**:
How a member earns: salary, commission, project share, or hourly. A member can have several at once. A commission rule gives a percentage of net receipts by deal-value tier, an attribution window, and a referrer share, from a day on; a new rule ends the one before.
_Avoid_: compensation, comp plan, contract

**Commission**:
What a member earns from the net receipts paid against the deals they own, if their own outreach falls in their rule's attribution window or a workspace owner grants an attribution exception, and from the deals they referred. Earned is from payments received; expected is from open deals weighted by stage and what is left to pay on won ones. Each payment has a statement.
_Avoid_: bonus, kickback

**Attribution exception**:
A workspace owner's reasoned decision to grant commission eligibility to a deal's rep when the attribution window has no qualifying touch. Each decision records the rep, deal, owner, time and reason. A correction or revocation is another decision in the same history.

**Attribution window**:
How many days before a deal was won the owner must have logged a touch with it, or its lead, for its receipts to earn them commission.
_Avoid_: lookback

**Referrer**:
The member who brought a deal in, who earns their referrer share of its net receipts.
_Avoid_: introducer, source (sources are channels)

**Earning**:
An amount a member is owed under one pay rule, accrued as it happens.
_Avoid_: wage, payslip, salary (a salary is one kind of pay rule)

**Payout**:
A record that money left the workspace to a member, made outside the app.
_Avoid_: payment (payments come in), transfer, payroll run

**Base currency**:
The currency the ledger is kept in: every line is also valued in it, and statements are read in it. Set per workspace, and fixed once anything is posted.
_Avoid_: home currency, functional currency, book currency

**Reporting currency**:
The currency a workspace sets its targets in, such as a yearly revenue target in USD while the ledger is in PKR. Actuals are converted into it from base.

**Exchange rate**:
What one unit of a currency was worth in the base currency on a day. A line takes the newest rate on or before its date, unless it carries the exact amount settled.
_Avoid_: FX rate (in the UI), conversion rate

**Exchange gain or loss**:
The difference between what an invoice in another currency was booked at in base and what the money that settled it was worth. Posted with the payment, to its own account.
_Avoid_: FX difference, revaluation

### Documents and files

**Document**:
A contract, SOW, proposal or other paper a party signs: a template version bound to its parties with filled fields, or an uploaded PDF. Linked to a company, deal, project or invoice; may amend or supersede an executed one.
_Avoid_: file (a file is bytes), agreement, PDF, contract (as the general word)

**Document status**:
Where a document is: draft, in review, sent, partly signed, executed, superseded, void, or expired. Executed means signed by everyone and locked.
_Avoid_: stage (stages belong to deals), state

**Template**:
A named kind of document the agency makes, such as its MSA, written in Typst. Its terms are in its versions.
_Avoid_: form, boilerplate

**Template version**:
One frozen text of a template and the fields it asks for. Never changed: new terms are a new version.

**Field**:
One fill-in of a template version: text, rich text, date, money, party, or company fact.
_Avoid_: variable, placeholder, merge field

**Version**:
One frozen PDF of a document with its SHA-256: rendered when sent, uploaded, a signed scan, or the executed copy. Signatures are made against one version; sending a new one needs them again.
_Avoid_: revision, draft

**Signer**:
A line on a document for someone to sign for the agency or for one party. A party line can copy a company contact's name, email and title into the draft and can name the client member who may sign. The signing trail records the membership that signed.

**Signature**:
A signer's typed name and consent, with the time, address and the hash of the version they signed. Never an AI agent's.
_Avoid_: e-signature, approval

**Review**:
The green, yellow or red flag a person puts on a document before it goes out, with comments. Red stops it being sent. An AI agent may write comments, never set the flag.
_Avoid_: approval (an approval names one decider and gates work), check

**Proposal**:
A document made from a deal, offering the work. It becomes the SOW when the deal is won, and the deal is won when its SOW or contract is signed.
_Avoid_: quote, estimate

**Party**:
A company in its role on documents: client, agency partner, vendor, contractor, advisor, or authority, with its country. A person working alone is a company marked individual. Only details it could share publicly; identity and tax numbers go in its restricted field.
_Avoid_: counterparty (in code), entity, vendor (as the general word)

**Restricted field**:
A party's identity or tax numbers, each behind its own permission, never in the portal, recorded with a reason, and audited.
_Avoid_: PII field, secret

**Country rule**:
What a party's country asks of documents with it: add-ons such as a DPA or the UK IDTA, and which personal details are fine to keep. A starter pack, not legal advice.

**Document event**:
One line of a document's legal audit trail: created, changed, reviewed, sent, withdrawn, viewed, signed, executed, superseded, voided, expired.
_Avoid_: activity (the app-wide log is a different thing)

**Audit log**:
Who looked at or changed something sensitive, such as a restricted field, when and from where. Never changed.

**File**:
Uploaded bytes and their metadata. Marked internal or client; only client files reach the portal. Kept in the file store: a folder, or any S3-compatible bucket.
_Avoid_: upload, media, asset (an asset is a production's file, with its licence)

**Legal profile**:
The agency's own company facts with their history: name, addresses, partners, registrations, tax IDs, bank accounts. Templates read it as it stood on a document's date.
_Avoid_: company settings, about

**Company fact**:
One dated value of the legal profile, such as `registered_office`. A change is a new value from a date; the old one stays.

**Statutory record**:
A file issued to the agency by an authority, kept under its original name with its hash. Archived, never deleted.
_Avoid_: certificate (as the general word), upload

**Resolution**:
A numbered decision of the partners, linked to what it authorises.
_Avoid_: minute, decision (in code)

**Policy**:
A versioned rule of the agency that members acknowledge.
_Avoid_: handbook, guideline

**Attachment**:
A file dropped onto a task, comment, message, deal, expense, or document.

### Inbox and history

**Activity**:
One record of something that happened, written once and never changed. The source for the project spine, the inbox, and audit.
_Avoid_: event, history, log entry, notification

**Feed**:
Only the visual pattern that lists activities down a spine. Not a thing that is stored.
_Avoid_: timeline, stream

**Inbox item**:
One thing waiting on one member, born from an activity. Read and done are separate: reading is looking, done is dealt with.
_Avoid_: notification, alert, ping, todo

**Inbox**:
The home screen: every inbox item not yet done, split into what needs you and what is waiting on others.
_Avoid_: notifications, home, dashboard

**Needs you**:
Inbox items that wait on the member reading them.

**Waiting on others**:
Inbox items about things the member started that someone else has to act on.
_Avoid_: pending, blocked
