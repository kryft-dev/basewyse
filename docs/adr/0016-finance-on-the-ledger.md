# Finance on the ledger

Basewyse keeps an agency's whole ledger, so that an agency keeping its books in a plain-text ledger-cli repository (Kryft's own was the model) can import its history and retire the repository. This records how the finance module sits on the ledger of [ADR 0001](0001-double-entry-ledger-under-the-money-documents.md), which is amended for base currency, and what it decided.

## Currencies

Each workspace has a base currency, which the ledger is kept and statements are read in, and a reporting currency, which targets are set in (`finance_settings`). Every line keeps its own currency and amount and carries its exact value in base; an entry balances in base, and one in a single currency also balances in it. Rates (`fx_rate`) are what one unit is worth in base on a day; a line takes the newest on or before its date unless it carries the amount settled, as ledger-cli's `@@` does. Settling a receivable or a payable credits or debits it at the value it was booked at, and the difference posts on its own to exchange gains and losses: the realised FX gain or loss. Amounts follow ISO 4217's exponents, so PKR keeps its paisa as ledger-cli journals write them, although browsers' CLDR data shows PKR without decimals.

## Payment routes

A payment keeps the gross the client paid against the invoice, then each leg in order (platform fee, withdrawal fee, conversion with the rate the two amounts imply, transfer fee, tax withheld), then the net that landed in a bank, cash or wallet account (`payment_leg`). The legs must add up: each fee is taken in the currency the money is in at that point, never all of what is left, and a conversion takes all of it. Everything before a conversion is valued at the rate it implies, so a USD fee taken before the money became PKR is worth what the conversion actually gave. Each fee or withholding posts to its own account in the payment's one entry. The payment keeps its gross, net and FX in base, which give gross revenue (for targets), net receipts (for commission) and fees and FX by route.

## The ledger itself

- **An editable chart** seeded from a template (a generic agency, or one in Pakistan with its tax accounts), each account a colon path. The app finds the accounts it posts to by code, so a seeded chart and the accounts the app opens on its own are the same accounts. Accounts are archived, never deleted. Equity is sensitive by default: shown only with `ledger.view.equity`.
- **Manual entries and reversals** (`ledger.post`), numbered per month without gaps (`JE-2026-12-001`), each with a payee, notes, a reference and receipts. An account may require a receipt; nothing posts to it without one. An invoice's own entries are changed by voiding the invoice, never by reversing them.
- **Closed months.** Closing a month (`period.close`) keeps the SHA-256 of its entries (`period_hash`), and the database refuses any entry dated in it and any change to its receipts. Only an owner reopens one (`period.reopen`), with a reason; both are kept in `period_event` and the audit log. This is Kryft's `LOCKED_PERIODS` check, enforced by the database instead of a script.
- **Customer advances** are income when invoiced, or a liability until recognised (`invoice.recognise`), as the workspace sets.

## Expenses, bills and subscriptions

An expense is claimed with its receipt and says who paid: one of the workspace's accounts, or a member's own money, which the workspace then owes them (`Liabilities:Due to:<them>`) until it is reimbursed. Someone else approves it, never the claimant or whoever paid (`refuseOwnClaim`), and approving posts it, split across accounts if needed, with the receipt going to the entry. Approving and reimbursing post as the server's own work once the permission is checked, so an approver need not read the whole ledger. Vendor bills are owed until paid, with tax withheld from the vendor. Subscriptions are kept for the forecast and are not posted on their own. Expenses have their own visibility area (`app.scope.expenses`).

Staff with `ledger.accounts.manage` can map an eligible custom or imported liability account to a team member. The mapping attributes the account's balance, including older postings, to that member in People and Overview. The audit log keeps the previous and new member, actor, time, and reason. Expense claim accounts retain their original member, and reimbursement settles the account credited by the claim.

### Link existing member liabilities

Open **Finance → Ledger → Member liabilities** with the **Set up the books and change the chart of accounts** permission. Start with **Unmatched** to review the current balances on eligible accounts. Choose **Link**, find the active team member by name or email, review the effect on their balance, and enter a reason before saving. Use **Linked → Change** to correct the member or set the account to **Unmatched**. **Mapping history** records who changed the link, when, and why.

Compare **Finance → Overview → People** with **Owed to members** on the Summary view. Both show the net ledger balance of linked member accounts in base currency as of today. Unmatched balances stay visible in Ledger while you review them. Expense claims use their automatically linked accounts. Paying a claim back in **Expenses & bills** reduces that balance through the reimbursement entry. A link only changes who the balance is reported for. Use the journal reversal workflow to correct a posted amount.

## Tax as data

A country pack (`packages/db/src/tax.ts`) holds withholding rates by what is paid for and the payee's filer status, taxes on fees, a cash-payment limit, the deposit day and the tax calendar; Pakistan's ships first. It is marked everywhere as not tax advice, is dated, and never stops anyone entering what was actually withheld. Filer status is public and lives on the company. The cash limit is a warning, not a block. The calendar's duties can go on the task list, once each, due on their day.

## Reports, exports and import

Statements (profit and loss, balance sheet, direct cash flow, trial balance), receivables aging, fees and FX by route, people costs and revenue against target are read from the ledger in base by `report.*` (`reports.financial.view`). They read the whole ledger, but sensitive accounts only with `ledger.view.equity`, and say when they left something out. Exports (`reports.export`) are CSV, Excel (a small writer of our own, no dependency) and PDF (Typst on the server, as for documents). The journal exports as a ledger-cli journal that hledger reads and that imports back to the same text; exporting it needs `ledger.view.equity`, since without partners' accounts it would not balance. Importing reads ledger-cli and hledger journals with includes, codes, tags, `@` and `@@` prices, an elided amount and `P` prices; it is all or nothing, refuses closed months, never posts an entry twice (by its code, or its text), and records receipt paths it cannot bring as missing receipts. Periodic transactions are skipped.

## Bank statement reconciliation

Open **Finance → Ledger → Reconciliation** and select a bank, cash, card or wallet account. Preview the CSV to check dates, currencies and amounts, then import the rows. Each statement row can match one or more journal lines on that account in the row's currency. Split allocations can cover only part of a journal line, and allocations for one row must sum to the exact signed statement amount. For example, a net deposit can match the gross deposit and the bank fee when both posted to the same bank account. Match converted funds to the posting in the statement currency at the amount that actually landed.

Reconciliation links preserve imported evidence and journal amounts. The ledger shows which cash postings are unmatched, partially matched, or fully matched. Reversals appear as separate postings and prior matches remain visible. Importing evidence into a closed month is allowed. Changing a match requires reopening any closed statement or posting month it touches. The audit log records imports and changes to allocations. Viewing reconciliation requires `ledger.view`. Importing or changing matches also requires `ledger.post`.

## Considered

- **Converting at report time instead of storing base on each line.** Rejected: a statement would change when a rate is corrected, and the exact settled amount (`@@`) would be lost.
- **One entry per leg of a payment route.** Rejected: one entry per payment keeps the receivable settled once and the FX difference in one place; the legs table keeps the detail.
- **Closing months by refusing posts in the API only.** Rejected for the same reason as the ledger's balance check: the database is the last line, whoever posts.

## Invoice delivery and client views

Issuing an invoice posts its receivable and commits the initial email jobs together. The background worker emails a link to the invoice in the client portal, which requires sign-in and the same authorization check used when opening an invoice from the portal itself. Staff can see the delivery result, retry confirmed failures and see when a client first opened the detail. Reminders remain a separate action for invoices still owed.

## Online invoice payments

A configured workspace can offer Stripe-hosted card Checkout. The portal applies
the existing invoice visibility and the `portal.invoices.pay` permission before
reserving funds. Verified Stripe balance transactions post through the same
receivable and payment route as manual payments. Stripe clearing holds the net
until payout, while each refund posts its own journal entry and reopens the
receivable. See [Online invoice payments](../api.md#online-invoice-payments) for
configuration and reconciliation.

## Not yet

Contractor pay rules other than commission (commission from net receipts came with sales, [ADR 0017](0017-sales-and-outreach.md)), payouts, scheduled report snapshots, budgets and funds, and per-workspace tax packs.
