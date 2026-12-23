# Sales and outreach

Basewyse runs an agency's sales, so that an agency running its pipeline in a separate tool or repository (Kryft's own was the model) can retire it. This records how the sales module is built on deals ([ADR 0014](0014-roles-and-permissions.md) for who sees what, [ADR 0016](0016-finance-on-the-ledger.md) for the money commission comes from) and what it decided. It replaces the overnight build's fixed stages.

## The pipeline

- **Stages are rows per workspace** (`pipeline_stage`), each with a win probability. The open ones are edited with `pipeline.configure`; one won and one lost stage are fixed in kind and only renamed. A deal keeps `stage_id` and `outcome` (open, won, lost), and a foreign key to `(stage, kind)` holds the outcome to its stage's kind, so no write can put a deal in "Won" while it is open. A new workspace gets researched → contacted → replied → call booked → proposal sent → contract sent → won / lost, from a trigger on `workspace`. Migration 0025 moved existing deals: lead → researched, contacted → contacted, proposal → proposal sent. Removing a stage archives it and moves its deals to a kept stage the caller names.
- **Lost reasons are a list** per workspace, so they can be counted; a lost deal gives one, words, or both.
- **Sources** (`sales_source`) are an editable list of platforms, hand-written outreach, the warm network, referrals and agency partners. A partner source names its agency's company, so each job it sends is its own deal under that agency.
- **A stage log** (`deal_stage_log`), written by a trigger whenever a deal is added or changes stage, gives the funnel: how many deals reached each stage, however they got there.

## Leads and outreach

- **Leads are apart from deals.** A lead keeps only what it shares in public, is given to a rep, and is checked against the workspace's qualification checks (worded per workspace in `sales_settings`). Converting one that passes them all makes its deal, for its company or a new one named after it, owned by its rep, from its source. The conversion is the server's write once the rep's permissions are checked, since a rep may add neither companies nor see a company's other deals.
- **A lead can link to a company contact.** A team member who can edit the lead and holds `contact.manage` can create a contact from the lead or select an existing active contact. A lead with a company selects contacts from that company. A lead without a company takes the selected contact's company. Creating a contact for a lead without a company also creates a company and requires `company.manage.all`. The lead keeps its identity, owner and touches, and those touches still count for its deal after conversion. Company and deal pages show active company contacts to members with `contact.view.all`.
- **The outreach log is append-only**, like the ledger: a trigger refuses any change or delete, whoever writes, because commission is attributed from it. A mistake is put right by a correcting touch. Each touch has a channel, a direction, a time, and proof: a link, or a file kept with its hash.
- **Nothing sends.** There is no procedure that sends outreach, and none will be added: people write it in their own email and apps. AI agents may research leads, tick checks, file briefs and log replies that came in; they are refused, in code, when they would log a sent message, convert or hand out a lead (`refuseAgent`).
- **Lead briefs** are filed through the API by an agent running outside Basewyse for a member who works the lead, and land in the rep's Inbox. The workspace takes at most `brief_daily_cap` a day (UTC). The count is read while the settings row is locked, so agents filing at once cannot pass it.

## Commission

- **A pay rule** per member, from a day on, gives a percentage of net receipts by deal-value tier (in base), an attribution window, and a referrer share. A new rule ends the one before; rules are never rewritten.
- **Commission accrues from net receipts**: what landed after every leg of a payment's route, in base, on the deal its invoice bills (`invoice.deal_id`, or the won deal that became the invoice's project). The deal's owner earns their tier's percentage if they logged a touch with the deal or its lead in the window before it was won; its referrer earns their share. It is worked out when read, from the rule in force on the day each payment was received, so a payment's statement does not change when a rule does later.
- **A workspace owner can record a missing-touch exception** for a deal and its rep. Each decision records the owner, reason and time. A correction or revocation appends a decision and preserves the history. A grant allows the usual pay rule to apply where natural attribution fails, so a correction can recalculate past statements without adding a second award or changing the outreach log.
- **Choosing the billed deal**: invoice authors can select a deal they can see for the billed company when creating or editing a draft. This lets an agency partner's invoices point to the individual jobs it sent. Changing the company clears the selection unless the author picks a deal for the new company.
- **Expected commission** weighs open deals by their stage's probability and counts what is left to be paid on won ones, by today's rules. Subtract payments in the deal's currency before converting the unpaid amount at today's rate, and subtract payments in other currencies at their booked base value.
- **Checkout refunds reduce commission on the original receipt.** The statement reflects the resulting change in net clearing cash. A fully refunded receipt earns zero. A failed refund can restore commission on the amount reapplied to the invoice. Funds held as a customer credit are excluded. The forecast deducts only the portions of payments still applied to the deal's invoices.
- **Who sees it**: each member their own (`commission.view.own`), the Sales lead and CFO everyone's (`commission.view.all`), rules set with `payrule.manage`. Commission is computed by the server, which reads payments a rep cannot; only the caller's own lines leave it.

## The dashboard

The sales dashboard replaces the Pipeline tab: an overview with the forecast (gross revenue received plus open deals closing this year, weighted by probability) against the revenue target, the funnel and conversion, sources, outreach per rep, proposals and contracts from documents, win and loss reasons, and a commission preview; then the board, leads, the outreach log, commission and setup. Figures come from the deals the caller sees, so a rep's dashboard is their own; the target and revenue need `sales.reports.view.all`. Amounts are in the reporting currency at today's rates, read as the server, and the dashboard says which currencies have no rate. The phone gets the overview, board and leads.

## Tasks

The overnight review's task items came with this work: tasks are numbered per workspace by a trigger from a locked counter row, so tasks added at once never share a number; they have a due day, and overdue ones lead the Inbox; a task in review waits in its reviewer's Inbox. The tax calendar's duties are tasks due on their day.

## Considered

- **Keeping the stage enum and adding labels.** Rejected: workspaces add and remove stages, and the forecast needs a probability per stage.
- **Attributing commission by the first touch's author.** Rejected for now: owning the deal, backed by one's own touch in the window, is simpler to explain and to check, and a referrer share covers the warm introduction.
- **Storing commission accruals as rows.** Rejected for now: worked out from the rule in force on each payment's day, a statement is stable without a second record to keep in step. Payouts, approval and statements as documents are still to come.

## Not yet

Commission approval and payouts (`commission.approve`, `payout.record`), contractor pay rules other than commission, per-agent tokens in the core (they are in `ee/`), importing an existing sales database, and conversion rates over time.
