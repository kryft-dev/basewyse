# Roles and permissions

Basewyse replaces its four fixed workspace roles (owner, admin, staff, client) with role-based access control that matches how small agencies are organised. A permission is a named action, `area.action[.scope]`, such as `deal.view.own` or `invoice.send`, with scopes own, project, company and all, a wider scope implying the narrower ones. A role is a named set of permissions stored per workspace. A member holds any number of roles and may do what any of them allows; there are no deny rules, because they make a union hard to read and a small agency rarely needs them. Owner is a flag on the membership, not a role: it grants every permission, and a workspace always keeps one, so nobody can lock everyone out by editing roles.

The permission catalogue is code (`packages/db/src/permissions.ts`), not data: code checks permissions by name, so a permission no code knows would do nothing. Names for modules still to come (documents, expenses, outreach, production, pay) are reserved now, so presets can carry them and those modules only add code.

Every workspace starts with preset roles: CEO, COO, CTO, CFO, Bookkeeper, Accountant, Sales lead, Sales rep, Account manager, Project manager, Developer, Designer, Editor, Contractor and Observer. Client roles are a separate list (Client viewer, Client contributor, Client admin, Agency partner) that can hold only portal permissions and go only to client members. That keeps [ADR 0003](0003-clients-reach-projects-through-their-company.md)'s boundary: no role edit can give a client a team permission, the API checks it, and the database refuses it too.

## How it is enforced

- **The API checks the exact permission.** One helper, `requirePermission`, answers 403 naming the missing permission. Money steps are separate permissions (create, send, void, record, and later approve and close), so the work can be split, and nobody approves their own claim (`refuseOwnClaim`).
- **Row-level security stays coarse.** Instead of a staff/client switch, each request sets one visibility setting per area (`app.scope.projects`, `tasks`, `deals`, `money`, `ledger`, `equity`) worked out from the member's permissions, and each policy reads the one for its area. An unset setting sees nothing. Client policies read only `app.client_company_id`, never these.
- **Nobody hands out more than they hold.** Without the owner flag, adding a permission to a role or giving someone a role needs every permission it adds.
- **Changes take effect at once.** Effective permissions are cached in Valkey per workspace and forgotten on any change; the sockets of the members it touches close, as on removal, and reconnect.
- **Project roles stay.** Manager, contributor and viewer still say what a member does on one project; `.project` permissions apply through them, `.all` permissions reach every project.

## Moving existing workspaces

Migration 0014 seeds the presets into every workspace and moves each member: owner to the owner flag plus CEO; admin to COO and CFO, which between them do what an admin could; staff to Developer, plus Sales rep for those who owned a deal; client to Client contributor, which is what the portal let every client do. Pending invites keep what they offered. Better Auth's organization plugin still needs `membership.role`, so the column stays, holding only `owner`, `member` or `client` as a mirror of the flags, kept by a trigger; the app never reads it and Better Auth's endpoints that would change it are refused.

## Open core

In the AGPL core: the presets, several roles per member, client roles, and changing a preset's permissions (or putting it back). In `ee/` ([ADR 0004](0004-agpl-core-paid-features-in-ee.md)): making brand-new roles, approval thresholds, time-limited access, and per-agent tokens. The core exposes these through `extendAccess` (`packages/api/src/extensions.ts`); without it, `role.create` answers 402.

## Consequences

- A new procedure decides its permission and calls `requirePermission` before it acts; a new workspace table says which `app.scope.*` setting it follows (docs/database-roles.md).
- Changing a preset in `PRESET_ROLES` changes only new workspaces. Existing ones keep theirs until someone changes them, or a migration does.
- A Sales rep no longer wins deals, as staff could: winning needs `deal.win`, which the Sales lead holds.

## Amended when documents were built (December 2026)

Contracts and records turned their reserved names into working permissions ([ADR 0015](0015-documents-and-signing.md)): `document.*`, `template.manage`, `records.*`, `party.tax.*`, `proposal.*`, `audit.view` and `portal.documents.sign`, and added `document.view.own`, `document.review`, `party.identity.view`, `party.identity.manage` and `portal.documents.view`. Visibility gained `documents`, `records`, `partyTax`, `partyIdentity` and `audit`. Migrations 0016 to 0018 added the new permissions to the presets in existing workspaces.

## Amended when finance was built (December 2026)

The finance module ([ADR 0016](0016-finance-on-the-ledger.md)) turned these reserved names into working permissions: `payment.fees.record`, `receivable.writeoff`, `ledger.post`, `ledger.accounts.manage` (which now also sets up the ledger), `fx.rates.manage`, `tax.manage`, `period.close`, `period.reopen` (owners only), `reports.financial.view`, `reports.export`, `targets.manage`, and the expenses area (`expense.*`, `vendor_bill.manage`). Visibility gained `expenses`, from `expense.view.*` (or `expense.submit.own`, which sees one's own). Reports read the whole ledger for `reports.financial.view`, with sensitive accounts still only for `ledger.view.equity`. The presets already carried these names, so existing workspaces needed no migration: the CFO approves, closes and manages the chart; the Bookkeeper posts, pays, records fees and exports but approves and closes nothing and sees no equity; the Accountant reads and exports, equity included. Pay rules, commission, payouts, budgets and funds stay reserved.

## Amended when sales were built (December 2026)

The sales module ([ADR 0017](0017-sales-and-outreach.md)) turned these reserved names into working permissions: `lead.*`, `outreach.*`, `sales.reports.view.own` and `.all`, `payrule.manage` and `commission.view.own` and `.all`; `pipeline.configure` now edits stages, lost reasons, sources and the sales settings. Visibility gained `leads`, `outreach` and `commission`. The presets already carried these names, so existing workspaces needed no migration: the Sales rep works their own leads and logs their own touches, the Sales lead sees and hands out every lead and sees everyone's commission, the CFO sets pay rules and sees everyone's commission, and everyone who does the work sees their own. `commission.approve`, `payout.record` and `earnings.view.*` stay reserved.

## Amended when production was built (December 2026)

The production module ([ADR 0018](0018-production.md)) turned these reserved names into working permissions: `production.view.project` and `.all`, `production.manage`, `brandkit.manage`, `render.run`, `task.client_visible` and `portal.tasks`, and added `asset.upload`, `asset.library.manage`, `approval.request`, `approval.decide` and `portal.approvals`. No new visibility setting: productions, runs, costs and approvals follow their project, and an NDA project's assets reach only the people on it. Migration 0037 added the new permissions to the presets in existing workspaces, as `PRESET_ROLES` now has them.

## Company contacts

`contact.view.all` and `contact.manage` now govern the company contact directory. Management includes viewing. The contacts row-level policy scopes reads and writes to the active workspace for team members. Company and deal pages still use their own read permissions, with contact details included only when the caller can view contacts. Existing preset assignments apply to these permissions. Contact access and access to a party's restricted identity and tax numbers are independently enforced.

Using a contact keeps the caller's permissions for the destination. Promoting a lead additionally requires permission to edit that lead and `company.manage.all` when it creates a company. Selecting a contact for a draft signer requires `document.create`, and inviting a contact to the portal requires `people.invite.client`. Signing and portal access depend on membership.

## CEO signing permission

The CEO preset includes `document.sign_on_behalf`. Migration 0044 adds it to existing CEO roles whose name, description and permission set match the previous default. The app uses a new version of its Valkey access keys, so the first request after the upgrade reads the migrated permissions. An owner can add the signing permission in Settings → Roles to a customized CEO role while retaining its other permissions. The **Put back as it came** action restores the full current permission set, including signing.
