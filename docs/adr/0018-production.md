# Production

Basewyse runs an agency's media production on top of projects. Video projects keep their tasks, deliverables, files, client approvals and money together. See [ADR 0003](0003-clients-reach-projects-through-their-company.md) for client access, [ADR 0014](0014-roles-and-permissions.md) for permissions, and [ADR 0016](0016-finance-on-the-ledger.md) for the ledger. The [December 2026 usability decision](../decisions/2026-12-05-usability-session-1.md#projects) retired the render runner integration.

## Productions are projects

A production is a project with a `production` row: its format (reel, edit, promo, product, episode, clip, other), brief, end client for white-label work, due day and stage. The project stays the spine: its people, tasks, channels, invoices and documents are the project's. A production starts on a new project or turns an existing one into one.

- **Stages** run brief → script → storyboard → assets → preview → approval → ready for delivery → delivered. Ready for delivery and delivered require an approved preview.
- **Deliverables** are the variants a production makes: a name, an aspect ratio, a resolution and a file name pattern with `{project}`, `{variant}`, `{date}` and `{version}`. A new production starts with a 9:16 reel and a 4:5 feed post.
- **Brand kits** belong to a company, not a production: colours, fonts, a logo in the file store, and do and don't rules. Every production for the company shows its kit, and `production.get` carries it, so an AI agent working on the production reads the rules as data.

## Files

`FileStore` (`packages/api/src/storage.ts`) has two implementations, chosen by `FILES_STORE`: the local folder in `FILES_DIR` (the default) and any S3-compatible bucket. The S3 store uses the official AWS SDK for JavaScript to sign and send object requests to AWS S3, Cloudflare R2, Backblaze B2 and self-hosted gateways. The dev Compose file provides a Versity gateway behind the `s3` profile for testing object operations and the API's file access rules. Receipts, statutory records and outreach proof move with the setting. The workspace logo stays a `data:` URL in its row so the invite and sign-in pages can load it before anyone signs in.

- **Assets** are a production's files, or, with no project, the shared library of music, sound effects, fonts and footage. Each keeps its source, licence, licence link, expiry and the credit the licence asks for, with its SHA-256. A library asset is never shared with a client.
- **The NDA flag is on the project.** An NDA project's assets are seen only by the people on it, whatever else they may see: an owner with every project in view sees none until added. Row-level security holds it (`asset_staff` reads `staff_on_project`), not just the API.
- **Clients** see a production's assets marked as shared with them. Asking a client to approve an asset shares it, since they must see what they approve.

## Upgrade from the render runner

Stop any external runner before updating. After applying migration 0047, remove integrations that called the render routes and revoke sessions or per-agent tokens dedicated to the runner. Team members upload previews and deliverables through the production's Assets and request preview approval from a named client or teammate.

Migration 0047 maps the former Final render stage to Ready for delivery and removes `render.run` from preset and custom roles. It moves the original reports to `render_run_archive` with read-only app access and keeps the links between the reports, uploaded assets, approvals and project costs. Existing files keep their storage keys and access rules. A historic final run still points to the named preview decision used at the time.

Journal entries, lines and balances stay intact. `production.margin` continues to include historical project costs and pass-through costs alongside approved expenses and invoice income in the base currency. Staff with project budget access can read each historical cost and its journal entry code. A historical approval still shows its named decision and attachments. Uploaded output files and external links from archived reports are available to staff who can see the approval and its production, subject to the production's NDA setting.

## Approvals

An approval is a record: who asked, the one member who decides, what for (an asset or a link), and its status (pending, approved, rejected, withdrawn). It is never inferred from chat.

- A preview goes to a client member of the production's company who holds `portal.approvals`, who decides it in the portal, on the web or the phone; or to a team member with `approval.decide`, for an internal yes. Internal steps go to team members with `approval.decide`.
- A named member decides once. The database refuses repeat decisions, changed approvers and requests to approve one's own work. AI agents can request approvals, and `refuseAgent` requires a person to decide.
- **Delivery waits for an approved preview.** `production.setStage` requires an approved preview on the same production before it can move to Ready for delivery or Delivered.
- Pending approvals wait in the approver's Inbox, or on the portal's front page for a client.

## Tasks shown to clients

A task on a client's project can be marked `client_visible` (`task.client_visible`). Clients holding `portal.tasks` see those tasks of their company's projects in the portal: number, title, status and due day, never who is on them. This narrows [ADR 0003](0003-clients-reach-projects-through-their-company.md)'s "never tasks" to "only the tasks shown to them": `task_client` is now a policy allowing exactly those rows, and assignees stay hidden.

## Chat attachments

A message can carry a file (`message.sendFile`, up to 25 MB; `file.upload` for the team, `portal.files.upload` for clients), kept in the file store and listed on the message. `message_attachment` follows its message, so whoever reads the channel may fetch it, and `message.attachment` checks that again. An NDA project's channels take no files: its files stay in its assets, where only its people see them.

## Permissions

`production.view.project` and `production.view.all` govern access to productions. Project managers can manage deliverables and stages with `production.manage`, and project-level managers can manage their own production. Editors can upload assets and designers can manage brand kits and the shared library. `approval.request` and `approval.decide` govern team approvals. Client roles use `portal.approvals` to decide the approvals that name them and `portal.tasks` to see tasks shared with them.

## Considered

- **Approvals as a kind of document review.** Rejected: a review is a flag on a document before it goes out; an approval names one decider and gates work. They stay separate words.
- **NDA as a separate bucket.** Not yet: one store with row-level security on who sees the rows is enough while the bytes are reached only through the API. A per-project bucket can come later behind the same interface.

## Not yet

Versions of a delivered file, captions and share copy stored with deliverables, and per-project buckets.
