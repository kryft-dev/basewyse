# Decisions from the version 2 build, reviewed 2026-12-05

Version 2 (roles, contracts and records, finance, sales, production) was built on 4 December 2026 by Claude subagents, one step at a time, on the `walking-skeleton` branch, following [the version 2 scope](2026-12-04-version-2-scope.md). They made the decisions below without the founders, and Hammad reviewed them all on 5 December. Kryft's real data was then loaded into a local review database (outside this repository), which raised the last few items.

## Review outcome (Hammad, 2026-12-05)

Everything in the log is kept, except where listed here.

### Changes

1. **The CEO preset can sign for the agency**, as well as owners (changes 12).
2. **A contacts list**: people at each company become contacts, reused as document signers and in sales (changes 11).
3. **Owners can override commission attribution** manually, with a recorded reason, when no outbound touch was logged (changes 21).
4. **S3 storage uses the official AWS SDK** instead of hand-written request signing (changes 27).

### Confirmed after the real-data import

- **Revenue is booked gross.** A foreign-currency invoice is income at its full amount; platform fees and conversion are costs, and a short payment stays owed until settled. This matches the revenue targets, which count gross.

### Build next

- Link members to the ledger accounts that record money owed to them, so "Owed to members" is real.
- Playbooks that create task checklists, and distribution packs (document bundles for third parties).
- A services and products list, and portfolio case studies with covers.
- Template previews that work with sample data for every template.
- Commission approval and payouts, with withholding.
- Bank statement import and reconciliation.
- Email the invoice, with a portal link, when it is sent.
- An in-app template editor that produces Typst.

## The original log

## Step 1: roles and permissions (cd729e2..5ee2b64)

1. Old admins became COO + CFO; staff became Developer, plus Sales rep if they owned a deal; owners kept the owner flag + CEO.
2. Sales reps can't win deals; only Sales lead, CEO and owners hold deal.win.
3. Nobody hands out a permission they don't hold, except owners.
4. Partner capital and pay accounts are flagged sensitive; hidden without ledger.view.equity, always hidden from clients.
5. Creating brand-new roles answers 402 without the paid edition (seam in packages/api/src/extensions.ts).
6. Every team member can read Settings → Roles; only roles.manage changes them.
   Open: deal page shows the edit form to view-only members (save refused); phone not run on emulator.

## Step 2: contracts and records (a830ad2..a859ca2)

7. PDFs stored in Postgres so the DB can lock them; statutory files in a local FILES_DIR volume behind a storage interface (no S3 yet).
8. Executed PDF = signed version's pages untouched + a signing-record page.
9. AI agents (Basewyse-Agent header, or ee identifyAgent hook) may draft and comment but cannot send, sign or set the review flag.
10. A red review flag blocks sending.
11. No contact table: signers are lines on the document, optionally tied to a member; a solo contractor is a company marked as an individual.
12. No preset role signs for the agency; only owners can.
13. Starter templates (MSA, SOW, mutual NDA, contractor agreement) written fresh; country pack UK/EEA/US/PK, not legal advice.
    Open: distribution packs, playbooks, in-app template editor, S3, auto-expiry, per-workspace country rules, editing signers in web UI.

## Step 3: finance (f1fd098..9c8a776)

14. PKR shown with two decimals (ISO 4217); old dev PKR amounts now read 100x smaller.
15. Base currency fixed after the first posting; defaults to the first line's currency. Existing dev lines in other currencies valued 1:1.
16. Reports visible with reports.financial.view; sensitive accounts still need ledger.view.equity. Journal export needs ledger.view.equity (else it wouldn't balance).
17. "Due to" accounts not sensitive; equity accounts sensitive by default.
18. Cash-payment limit only warns. Tax calendar tasks put the due date in the title (tasks have no due dates yet).
19. Pakistan tax rates approximate; need an accountant's check.
    Open: bank import/reconciliation, email invoices on send, commission/pay rules, receipt claims on phone, partial vendor-bill payments, chart hover. Full test suite not re-run after last fix.

## Step 4: sales (a9ba3e7..a954124)

20. Default stage win probabilities 5/10/20/35/50/75%.
21. A rep earns commission only with a logged outbound touch on the deal or its lead within the attribution window before the win; flat percentage by deal-value tier.
22. Commission is computed when read, using the rule in force on each payment's day (nothing stored).
23. Expected commission: open deals value x stage probability; won deals value minus paid.
24. AI agents refused for outbound touches, converting and assigning leads; no send procedure exists.
25. Converting a lead creates company and deal as a server write (rep doesn't need company.manage.all).
26. An invoice without dealId counts for the won deal that became its project.
    Open: commission approval and payouts, deal picker on invoices, pay rules limited to 1-2 tiers in web form, phone not run on device.

## Step 5: production (2e15a65..50728b8)

27. S3 driver written without the AWS SDK (own request signing); dev S3 is Versity's gateway (--profile s3) since MinIO's image left Docker Hub. Local folder stays the default.
28. NDA project files hidden even from owners who aren't on the project (DB-enforced).
29. Workspace logo stays in the database (shown before sign-in).
30. The render runner is an ordinary member with render.run, signing in with a session token plus the agent header.
31. A posted run's cost is fixed; corrections go through the ledger.
32. Chat attachments refused in NDA projects' channels.
    Open: team-side production screens on phone, phone can't play approval previews, provider invoices not matched to runs, possible PM read-back bug on project.create.
