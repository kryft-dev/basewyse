# Version 2 scope, decided 2026-12-04

After reviewing the walking skeleton, Hammad set the direction for the next version: Basewyse must be able to run a small agency completely, so that Kryft can retire the separate repositories it uses today for contracts and company records, bookkeeping, video production and sales outreach. Kryft moves in first, with its real data loaded into a local review database (never into this repository).

The decisions below came from a study of how Kryft actually works and four rounds of questions. They replace the fixed workspace roles recorded in [the overnight build's decisions](2026-12-04-overnight-build.md). The 16 changes listed there still stand.

## Roles and permissions

- **Role-based access control.** Permissions are fine-grained, named `area.action[.scope]` (for example `deal.view.own`, `invoice.send`, `ledger.post`), with scopes own, project, company and all.
- **Roles are named sets of permissions**, stored per workspace. A member can hold several roles, and their permissions add up; there are no deny rules.
- **Owner is a flag, not a role.** It carries every permission, and a workspace always has at least one owner.
- **Preset roles**, seeded in every new workspace with permissions preselected:
  - leadership: CEO, COO, CTO, CFO;
  - money: Bookkeeper, Accountant (external, read-only);
  - sales and accounts: Sales lead, Sales rep, Account manager;
  - delivery: Project manager, Developer, Designer, Editor, Contractor, Observer.
- **Client roles are a separate list** (Client viewer, Client contributor, Client admin, Agency partner) offering only portal permissions. Clients stay behind the boundary in [ADR 0003](../adr/0003-clients-reach-projects-through-their-company.md).
- **Money steps are separate permissions** (create, send, record, post, approve, close), and nobody approves their own claim.
- **Row-level security** moves from the staff/client switch to one visibility setting per area, computed from the member's roles for each request; the API checks the exact permission.
- **Open source and paid:** preset roles, several roles per member, client roles and editing a preset's permissions are in the AGPL core. Creating new roles, approval thresholds, time-limited access and per-agent tokens are in `ee/`. ADR 0004 is to be amended.

## Contracts and records

- **Templates:** Typst runs inside the Docker image and renders PDFs on the server, so existing Typst templates import unchanged. An in-app editor that produces Typst is added for agencies who don't write it. Templates are versioned and declare typed fill-in fields (text, rich text, date, money, party field, company fact).
- **Documents:** a template version bound to parties, with filled fields, links (company, deal, project, invoice), statuses (draft, in review, sent, partly signed, executed, superseded, void, expired), amendments and supersession.
- **Signing:** upload a signed scan, or the client signs in the portal. The executed PDF is hashed and locked. Only members allowed to sign for the agency can sign, and AI agents are refused in code.
- **Party records** hold only details the counterparty could share publicly. Identity numbers live in a restricted field, never shown in the portal, with a reason recorded when they are entered.
- **Country rules:** choosing a party's country shows the add-ons its law needs (for example a DPA or the UK IDTA) and which personal fields are acceptable.
- **Review before sending:** each document gets a green, yellow or red review, which an AI agent can draft as comments.
- **Records:** the agency's legal profile with dated history (addresses, partners, registrations, tax IDs, bank accounts) that templates read; statutory records stored under their original file names; numbered resolutions linked to what they authorise; versioned policies members acknowledge; playbooks that create task checklists.
- **Distribution packs:** send a bundle of documents where each recipient gets only theirs, with a record of what was sent.
- **Proposals** are documents made from a deal, becoming the SOW when the deal is won.

## Finance

- **Two currencies per workspace:** a base currency for the books and a reporting currency for targets. Every line keeps its own currency plus the exact base amount settled. This replaces the "base currency" change from the overnight review.
- **Payments record the whole route money took:** gross received, then each leg (platform fee, withdrawal fee, currency conversion with its rate, transfer fee, withholding), then the net into a bank account. Each leg posts to its own account, and FX gains and losses post automatically. This gives both gross revenue (for targets) and net receipts (for commission).
- **Books:** an editable chart of accounts seeded from a template; manual journal entries and reversals; a receipt required to post where the account says so; "paid by" on every expense, so a partner's own card creates an amount owed to them; monthly close that locks the period with a hash, reopened only with a reason; bank statement import and reconciliation.
- **Customer advances** are booked as a liability or as income, set per workspace.
- **Tax** is a country pack stored as data, with Pakistan's (withholding by filer status, card advance tax, sales tax on fees, the cash-payment limit, deposits, a tax calendar) shipped first.
- **The finance dashboard** replaces the Money tab, with: overview (cash per account, owed to and by, profit, revenue against target); statements (P&L, balance sheet, cash flow, trial balance); receivables aging and short payments; expenses, subscriptions and vendor bills; fees and FX by payment route; people costs (commission statements, payouts, partner draws kept separate); exports to CSV, Excel and PDF; and ledger-cli import and export.

## Sales

- **Deal stages are editable per workspace**, with won and lost as fixed types. The default for a new agency: researched → contacted → replied → call booked → proposal sent → contract sent → won / lost. This replaces the overnight review's "keep fixed stages".
- **A deal is won when its SOW or contract is signed.** Each job an agency partner sends is its own deal under that agency.
- **Source channels** include platforms such as Upwork, hand-written outreach, warm network and referrals, and agency partners.
- **Outreach:** leads exist apart from deals, with qualification checks; every touch is logged with proof, and the log is append-only because commission attribution depends on it; an AI agent prepares each lead's brief as an Inbox item for the rep, capped per day; each rep sees the expected commission on their own deals, and the sales lead and CFO see everyone's.
- **No automated email sending.** Outreach is written by people.
- **The sales dashboard** replaces the Pipeline tab: board, overview and forecast against target, funnel and conversion, sources, outreach activity, proposals and contracts, win and loss reasons, and commission preview.

## Production

- **Rendering stays outside Basewyse.** An external render runner rents machines and reports each run's machine, minutes, cost and output files through the API. Cloud credentials never enter the core.
- **Production projects** carry a format, deliverable variants (aspect ratio, resolution, file name), and stages from brief to delivery.
- **Brand kits** per company (colours, fonts, logo, do and don't rules) show on every project for that company and are given to AI agents.
- **Assets** live in S3-compatible storage, with a shared library carrying licence details, and an NDA flag that keeps a project's files private to its members.
- **Render costs** post to the project and the ledger, so margin includes compute.
- **Approvals:** the client approves a preview in the portal before a final render, and approval requests are records with a named approver, never inferred from chat.

## Other modules

- **Expenses and contractors:** expenses with receipts and approval; contractor pay rules, commission on net receipts, statements and payouts with withholding.
- **Goals and targets:** yearly revenue targets with actuals from the books, the monthly gap, and fund rules.
- **Company tasks and compliance:** tasks outside projects, with goal and source links; recurring statutory duties create tasks.
- **Time, project costs and portfolio:** time tracking, cost and margin per project, and finished projects turned into case studies.

## Order of work

Roles → contracts and records → finance → sales → production, then the other modules. Kryft's real data is imported into a local review database as each module lands, by an importer kept outside this repository.
