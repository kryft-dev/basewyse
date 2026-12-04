# Production

Basewyse runs an agency's media production, so that an agency keeping its video jobs in a repository of folders and render scripts (Kryft's own was the model) can move the work, the files and the money into Basewyse and keep only a small render tool outside it. This records how productions are built on projects ([ADR 0003](0003-clients-reach-projects-through-their-company.md) for what clients see, [ADR 0014](0014-roles-and-permissions.md) for who may do what, [ADR 0016](0016-finance-on-the-ledger.md) for the ledger costs post to) and what it decided.

## Productions are projects

A production is a project with a `production` row: its format (reel, edit, promo, product, episode, clip, other), brief, end client for white-label work, due day and stage. The project stays the spine: its people, tasks, channels, invoices and documents are the project's. A production starts on a new project or turns an existing one into one.

- **Stages** run brief → script → storyboard → assets → preview → approval → final render → delivered. They move forwards and back freely, except that the final render and delivery wait for an approved preview (below).
- **Deliverables** are the variants a production makes: a name, an aspect ratio, a resolution and a file name pattern with `{project}`, `{variant}`, `{date}` and `{version}`. A new production starts with a 9:16 reel and a 4:5 feed post.
- **Brand kits** belong to a company, not a production: colours, fonts, a logo in the file store, and do and don't rules. Every production for the company shows its kit, and `production.get` carries it, so an AI agent working on the production reads the rules as data.

## Files

`FileStore` (`packages/api/src/storage.ts`) has two implementations, chosen by `FILES_STORE`: the local folder in `FILES_DIR` (the default) and any S3-compatible bucket. The S3 store signs requests itself with Signature Version 4 over `fetch`, so the core takes no cloud SDK and works with AWS S3, Cloudflare R2, Backblaze B2 and self-hosted gateways alike; the dev compose file has a small S3 gateway behind the `s3` profile, and the store's contract is tested against both (the bucket mocked). Receipts, statutory records and outreach proof move with the setting. The workspace logo stays a `data:` URL in its row: it is small, and the invite and sign-in pages read it before anyone signs in.

- **Assets** are a production's files, or, with no project, the shared library of music, sound effects, fonts and footage. Each keeps its source, licence, licence link, expiry and the credit the licence asks for, with its SHA-256. A library asset is never shared with a client.
- **The NDA flag is on the project.** An NDA project's assets are seen only by the people on it, whatever else they may see: an owner with every project in view sees none until added. Row-level security holds it (`asset_staff` reads `staff_on_project`), not just the API.
- **Clients** see a production's assets marked as shared with them. Asking a client to approve an asset shares it, since they must see what they approve.

## Render runs

Rendering stays outside Basewyse. An external runner rents a machine, renders and gives it back; it signs in as a member holding `render.run` (with a session token, or with `ee/` a per-agent token) and sends the `Basewyse-Agent` header. It reports each run: the deliverable, preview or final, the provider, machine type, GPU or not, when it started and ended, the minutes billed, the cost, whether the cost is passed through to the client, a log link, and its outputs as links or uploaded files (which become assets of the production). Its cloud credentials, container image and reaper never come into Basewyse, which keeps them out of every self-hosted instance and out of the AGPL core's attack surface.

When a run ends with a cost, the cost posts once, as the server's own work once `render.run` is checked: a journal entry debiting `Expenses:Production:Rendering` (or `Rendering billed on` for pass-through) against `Liabilities:Payable:Render providers`, and a `project_cost` row pointing at the run and the entry, unique per run. The provider's invoice later settles the payable like any vendor bill. After posting, a run's cost and minutes no longer change; a correction is made in the ledger. `production.margin` (`project.budget.view`) reads income from the project's invoices and takes off render costs, pass-through costs and approved expenses on the project, all in base, so margin includes compute.

## Approvals

An approval is a record: who asked, the one member who decides, what for (an asset, a run, a link), and its status (pending, approved, rejected, withdrawn). It is never inferred from chat.

- A preview goes to a client member of the production's company who holds `portal.approvals`, who decides it in the portal, on the web or the phone; or to a team member with `approval.decide`, for an internal yes. Internal steps go to team members with `approval.decide`.
- Only the member named decides, once. The database refuses a second decision and a change of approver, and refuses a request to approve one's own request. AI agents may ask, never decide (`refuseAgent`), so the render runner's token can report runs but cannot approve them.
- **The final render waits for an approved preview.** `renderRun.report` refuses a final run without one and records the approval it went ahead on; `production.setStage` refuses the final render and delivery stages without one; and a trigger refuses a final run whose approval is not an approved preview of the same production, whoever writes.
- Pending approvals wait in the approver's Inbox, or on the portal's front page for a client.

## Tasks shown to clients

A task on a client's project can be marked `client_visible` (`task.client_visible`). Clients holding `portal.tasks` see those tasks of their company's projects in the portal: number, title, status and due day, never who is on them. This narrows [ADR 0003](0003-clients-reach-projects-through-their-company.md)'s "never tasks" to "only the tasks shown to them": `task_client` is now a policy allowing exactly those rows, and assignees stay hidden.

## Chat attachments

A message can carry a file (`message.sendFile`, up to 25 MB; `file.upload` for the team, `portal.files.upload` for clients), kept in the file store and listed on the message. `message_attachment` follows its message, so whoever reads the channel may fetch it, and `message.attachment` checks that again. An NDA project's channels take no files: its files stay in its assets, where only its people see them.

## Permissions

`production.view.project` and `.all`, `production.manage` (format, deliverables, stages, NDA; a project's managers may too), `brandkit.manage`, `asset.upload`, `asset.library.manage`, `render.run`, `approval.request`, `approval.decide`, `task.client_visible`, and for clients `portal.tasks` and `portal.approvals`. Migration 0037 adds them to the presets in existing workspaces: the Project manager runs productions and asks for and gives approvals; the Editor uploads and reports renders; the Designer keeps brand kits and the library; the COO and CEO hold them all; the CTO reports renders and approves; every client preset sees shown tasks, and those that may talk approve.

## Considered

- **Renting machines from Basewyse.** Rejected: cloud credentials, a box image and a reaper are infrastructure, not agency software, and every self-hosted instance would carry them.
- **Approvals as a kind of document review.** Rejected: a review is a flag on a document before it goes out; an approval names one decider and gates work. They stay separate words.
- **An AWS SDK for S3.** Rejected: one signed PUT and GET is a few dozen lines, and the SDK is large and AWS-shaped; the signing is checked against a real S3 gateway in development.
- **NDA as a separate bucket.** Not yet: one store with row-level security on who sees the rows is enough while the bytes are reached only through the API. A per-project bucket can come later behind the same interface.

## Not yet

Versions of a delivered file, captions and share copy stored with deliverables, matching render costs to the provider's invoice, importing a studio repository's job specs, and per-project buckets.
