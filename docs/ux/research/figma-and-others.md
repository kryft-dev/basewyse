# Interaction patterns worth stealing: research note

For Basewyse (sales, projects, chat, money, contracts, video, client portal, agents as teammates). Compiled 2026-12-05 from vendor docs, blogs and changelogs. Where a primary source was silent I say so, and anything I describe from general product knowledge rather than a cited page is marked _(observed, unverified)_.

The big idea across all ten: **one list, one selected thing, one context panel, one command surface.** Every strong tool here comes down to a navigable collection on the left or centre, a selection, a panel that changes with that selection, and a keyboard command layer over the top. The rest is detail on top of that.

---

## 1. Figma (UI3, 2024)

**Layout anatomy.** UI3 ended up with **fixed, resizable side panels** after a floating-panel beta was rolled back. Figma's design post says the floating panels cramped the canvas, made rulers less useful, and, decisively, _"slowed people down"_. The final layout:

- **Left navigation panel:** file name, branch and project at the top, then pages, then the layer tree. Figma kept it as "a logical place" for future navigation features to extend into.
- **Right properties panel:** fixed and resizable. It is contextual: what it shows depends on the selection. Component controls come first, layout options are unified into one block, constraints are expanded by default, and auto layout always shows pixel values and resize mode.
- **Toolbar at the bottom, floating**, in every Figma product.
- **Visible property labels** that match the screen-reader aria-labels. A minimal, icon-only labelling approach was tried and dropped because it hurt accessibility.
- Small reversals worth noting: blend mode got an inline dropdown again (an icon button hid the current value), and "clip content" went back to a checkbox (a dropdown cost an extra click). **Showing the current value beats saving space.**

**Minimise UI (Shift+\\).** Collapses both side panels for distraction-free work. If you select something while minimised, the properties panel **temporarily floats back** and then goes away again. Figma refused requests to hide only the right panel and kept the single minimise toggle instead.

**Actions (Cmd+K; formerly quick actions on Cmd+/).** One searchable menu for commands, assets, plugins, widgets and AI tools. Moving it from Cmd+/ to Cmd+K broke some users' muscle memory (Cmd+K used to insert a link), so **pick your palette key once and never move it.**

**Multiplayer.** Avatars of everyone in the file sit in the toolbar. Clicking an avatar **follows** that person: your viewport tracks theirs. **Spotlight** asks everyone to follow you, and a Stop button appears at the top of the canvas. Following is silent: the person you follow isn't told. Your cursor stays visible to others either way. Viewers can hide other people's cursors (View → Multiplayer cursors), but forum threads complain that setting doesn't persist between sessions.

**Comments.** Comments are pinned to a point on the canvas, with threads and resolve. _(observed)_

**Steal this:**

- A three-zone shell: **navigator left (fixed, resizable), canvas/list centre, contextual inspector right (fixed, resizable)**, with a minimise toggle that brings the inspector back on selection.
- The inspector's sections and their order follow the selected object type. A task, a deal, an invoice line and a video version each get their own inspector recipe.
- Always show current values and visible labels, even if they cost some space.
- Presence: avatars of who is viewing this record or project in the header. Clicking one follows them (for example during a client walkthrough). "Present to client" is Spotlight for portal reviews.
- Comments pinned to a location: a point on a design, a line in a contract, a timecode in a video, a cell in an invoice.
- One palette key for the whole app (Cmd+K), with commands, records and AI in one list.

Sources: https://www.figma.com/blog/our-approach-to-designing-ui3/ · https://www.figma.com/blog/making-the-move-to-ui3-a-guide-to-figmas-next-chapter/ · https://help.figma.com/hc/articles/23954856027159 · https://help.figma.com/hc/en-us/articles/23570416033943-Use-quick-actions · https://help.figma.com/hc/en-us/articles/360040322673

---

## 2. Superhuman

**Speed as the product.** Superhuman's blog states the 100ms rule (credited to Gmail creator Paul Buchheit: the point "where interactions feel instantaneous") and treats it as a **ceiling**. The team aims for **under 50ms** wherever possible, and a newer renderer reportedly shows an email in about 32ms. The mechanisms are:

- **A local database** of mail in the app or browser, so threads open instantly and work offline.
- Aggressive caching on top of the Gmail and Outlook APIs.
- **Preloading and prerendering** of the threads you are most likely to open next.
- **No loading animations.** Time isn't spent on spinners.

**Keyboard-first, taught in place.** Shortcuts replace mouse gestures, and **shortcut hints are shown in the UI** next to the actions they trigger. **Superhuman Command (Cmd+K)** is the fallback when you don't know a shortcut: search the command library instead of digging through menus. Every palette result shows its shortcut, so the palette teaches you how to stop needing it.

**Split Inbox.** The inbox is split into tabs (team, VIPs, calendar, news, tools and custom splits defined by queries), so you work one category at a time. Each split is its own small queue.

**Getting to zero.** _Done_ (E) archives a thread. _Remind me_ (H) snoozes it until a time, or until there is no reply. _Select All from Here_ marks a whole run done or snoozed. Done means out of view, not deleted. Empty inbox shows a calm full-screen image as the reward. _(the reward is observed)_

**Steal this:**

- A latency budget written into the definition of done: **≤100ms for every interaction, aim for 50ms**. Use a local cache (TanStack Query or a sync engine), optimistic writes, and prefetch the next likely record (the next row in the list, hovered links).
- **Split views as tabs over one queue:** "My work / Waiting on client / Overdue / Agent proposals" in a person's home, or "Needs reply / Clients / Team" in chat.
- **Done / Snooze / Remind-if-no-reply** as standard verbs on anything inbox-like: notifications, approvals, client messages, unpaid invoices.
- A shortcut hint on every button and every palette row. A palette that teaches.
- A real zero state that rewards an empty queue.

Sources: https://blog.superhuman.com/superhuman-is-built-for-speed/ · https://blog.superhuman.com/how-to-split-your-inbox-in-superhuman/ · https://blog.superhuman.com/the-fastest-email-experience-ever-made/

---

## 3. Things 3 (Cultured Code)

**Restraint.** It has won two Apple Design Awards. A to-do opens as a clean page and **extra fields stay hidden until you need them**: tags, checklist and deadline appear as small icons, not empty form fields. **Slim Mode** collapses the sidebar. Progress pies show project completion in the sidebar.

**When, not just due.** The lists are based on start time:

- **Today** (Cmd+2) gathers anything starting today from every project. **This Evening** is a section at the bottom of Today.
- **Upcoming** (Cmd+3) is a day-by-day agenda of scheduled and repeating items, deadlines and calendar events. Dragging an item to another day reschedules it.
- **Anytime** (Cmd+4) is everything actionable now.
- **Someday** (Cmd+5) holds parked items, shown with **dotted checkboxes** so they visibly mean "not now".
- **"When" (start) and "Deadline" are separate fields.** The Jump Start popover sets Today, This Evening, a date, a reminder or Someday. Dates can be typed in plain language ("tomorrow", "in four days").

**Magic Plus.** The floating + button can be **dragged to the exact spot** where the new item should go: between two to-dos, under a heading, onto a day in Upcoming. Dropping it on the left margin creates a **heading**, and an Inbox target appears to the side.

**Headings, not cards.** Projects are one vertical list split by **headings**. Dragging a heading moves its group, and a heading can be archived along with its to-dos. Headings were _the_ signature addition in Things 3.

**Keyboard.** _Type Travel_: on Mac, start typing anywhere, with no shortcut, and Quick Find opens to jump to a project, to-do or tag. Typing a tag gives an app-wide filter. **Quick Entry** is a global hotkey that captures a to-do from any app. Pasting a bulleted list into a to-do turns it into a checklist.

**Steal this:**

- Separate **start ("when") from deadline** on tasks and on follow-ups (deals, invoice chasers). Build **Today / Upcoming / Anytime / Someday** as the person's home, gathered across every project and client.
- **Headings inside a project list** as the default task layout. Boards are an optional view, not the default.
- Fields that appear only once used. A new task is a title and nothing else.
- Type-to-jump: printable keys on a list focus the palette or search.
- Drag-to-place creation: insert between rows. Inline "+" on hover between rows on the web.
- Visual mood for priority: dotted or dimmed for Someday, no red until something is truly overdue.

Sources: https://culturedcode.com/things/features/ · https://culturedcode.com/things/support/ · https://www.macstories.net/reviews/things-3-beauty-and-delight-in-a-task-manager/

---

## 4. Raycast

**Root search + action panel.** One input searches apps, commands, extension commands, files and history, ranked by **frecency**. The panel has a reset-ranking action, which shows ranking is learned.

**Action panel (Cmd+K on a selected item).**

- **↵ runs the primary action**, the first in the list and shown at the top, without opening anything. ⌘↵ runs the secondary action (per the developer docs and shortcut list).
- Cmd+K opens **all actions for the selected item**, grouped in sections (Favorites, Configure, Deeplink, Manage, plus sections an extension defines).
- **Every action shows its shortcut on the right**, so the panel doubles as a cheat sheet.
- A "Search for actions…" field at the top fuzzy-filters actions into one flat list while you type.
- Submenus (Configure → Set Hotkey / Set Alias) can open **inline custom views** such as a shortcut recorder. Esc goes back one level.
- Destructive actions are shown in red. Developers give each action an icon, title, shortcut and section.
- The action-panel hint sits in a **bottom bar** that shows the primary action name and "Actions ⌘K".

**Extensions.** Each extension contributes commands that appear in root search as first-class items. Each command can get a user-assigned hotkey or alias straight from the action panel, with no trip to Settings.

**Steal this:**

- **Two-level command model:** Cmd+K with nothing selected is global (go to, create, ask an agent). Cmd+K with a row selected (or "." / right-click) is **that row's action panel**: Mark paid, Send reminder, Convert to project, Assign to agent…
- **Enter = primary action, Cmd+Enter = secondary** on every list.
- A footer bar in lists showing "↵ Open · ⌘K Actions".
- Frecency ranking in the palette. Aliases ("inv" → New invoice).
- `ee/` features and integrations add commands to the palette through an extension point (this matches ADR 0004), so they appear in the palette like built-ins.

Sources: https://manual.raycast.com/action-panel · https://manual.raycast.com/keyboard-shortcuts · https://developers.raycast.com/api-reference/user-interface/action-panel

---

## 5. Attio (+ Folk, Pipedrive) — CRM records and pipelines

**Data model.** Objects (People, Companies, Deals, custom) hold records. **Lists** are working sets of records with their own list-only attributes (for example a stage that exists only in a pipeline list). **Views** (table or kanban) are saved filter, sort and column configurations over an object or list.

**Kanban needs a status attribute.** Each status option becomes a column, and a "No stage" column catches the rest (it can be hidden in View settings → Visible columns). Editing or reordering stages applies to every view of the object. For several pipelines, Attio recommends **one Deals object, a select attribute for the pipeline, and a filtered view per pipeline, hiding stages that don't apply rather than deleting them.** Kanban can group by any status-type attribute.

**Record page (2026 redesign, "your most-used screen, rebuilt for speed").**

- **Header, top left:** record name, key information and the main actions together. Comments open from the header.
- **Attribute/detail panel on the left**, "where the eye lands first", with **search across all attributes** by name.
- **Resizable sections:** drag to give list memberships or activity more room. List cards switch between **compact** (more lists visible) and **standard** (inline editing).
- **Comments in a sidebar** so you can reply without leaving the record.
- **Activity timeline** with automation events **collapsed by default** to cut noise, filtered by event type through view settings.
- Overview tab: a summary, upcoming meetings and tasks, recent email.
- **Relationship tabs:** each relationship attribute (Company → People, Company → Deals) can become a tab that shows the related records as a table with columns you pick.

**Pipedrive "rotting".** Each stage gets a "Rotting in (days)" setting. A deal with no activity for that long turns **red on the board**. Completing an activity or an email event resets the timer. Pipedrive's docs admit a weakness: a future-scheduled activity doesn't stop rotting, and some resets are invisible, which confuses people.

**Folk** groups contacts in lightweight pipelines by status. _(not verified from primary docs)_

**Steal this:**

- **Board and table are two views of the same Deals list.** Stages are a status attribute with a "No stage" catch-all, saved views per pipeline, and per-view hidden stages.
- **Record page recipe:** header (name, key attributes, primary actions, presence, comments button) → left attribute panel with attribute search → centre tabs (Overview · Activity · relationship tabs such as Projects, Invoices, Contracts, Videos) → comments sidebar.
- Relationship tabs are configurable tables, so a Client page _is_ a hub: deals, projects, invoices, contracts, files.
- Timeline: **people's events loud, system and automation events collapsed**, with a type filter. Collapse agent actions into "Agent made 7 changes ▸".
- **Staleness signal:** a per-stage "days without activity" threshold that tints the card. Count _scheduled_ next steps as activity (avoid Pipedrive's flaw) and show _why_ a card is stale on hover.

Sources: https://attio.com/changelog/2026/record-page-redesign · https://attio.com/help/reference/managing-your-data/records/configure-record-pages · https://attio.com/help/reference/attio-101/attios-data-model/understanding-records · https://attio.com/help/reference/managing-your-data/views/create-and-manage-kanban-views · https://attio.com/help/reference/how-to-guides/creating-multiple-pipelines · https://support.pipedrive.com/en/article/the-rotting-feature

---

## 6. Notion / Height — databases, views, properties, relations

**One database, many views.** Notion's guide on choosing a view:

- **Table**: every row opens as a full page with properties at the top and free content below.
- **Board**: grouped by Select, Multi-select or Person (or status).
- **Calendar**: drag an item to another day and the date property changes.
- **Timeline (Gantt)**: needs a start and an end date.
- Also gallery, list, chart, feed, map and forms.

Each view has its own filter, sort, grouping and visible properties. Views live as **tabs above the database**.

**Relations and rollups.** A relation property links rows across databases (Projects ↔ Clients). Rollups aggregate across a relation (sum of invoice amounts on a client). Database page layouts let you pin key properties into a header and move the rest into a side panel. _(layouts: observed)_

**Height** (shut down in 2025) put task lists, kanban, calendar and gantt over the same tasks, with chat threads on every task. Its lasting idea is **a discussion on every record**, which Linear and Attio also adopted. _(from memory, not re-verified)_

**Steal this:**

- **Every collection** (tasks, deals, invoices, contracts, videos) gets the same view system: table · board · calendar · timeline, saved as tabs with filter, sort, group and columns. Build it once and reuse it everywhere.
- Calendar and timeline are **direct-manipulation editors** of date properties, not read-only.
- Rows open as pages (or in a side peek) with properties in a header and a discussion thread below.
- Relations with rollups for agency maths: Project → total logged hours, Client → outstanding balance, Deal → expected revenue.

Sources: https://www.notion.com/help/guides/when-to-use-each-type-of-database-view · https://www.notion.com/help/category/database-views

---

## 7. Finance UX: Mercury, Ramp, Stripe, Xero

**Mercury, Transactions page (2025 update).**

- A **cashflow chart on top**: money in vs out, current month by default, zoomable to days or a custom range, and **it follows the table's filters**.
- A "money movement" breakdown showing the top five inflow and outflow sources (by account, card, category, merchant type).
- One-click filters for date, keyword and amount, plus advanced filters (category, merchant type, team member, GL code).
- **Saved "Data Views"**, with defaults "My transactions", "Monthly money in" and "Monthly money out".
- Bulk-select to edit category and GL code, then sync to QuickBooks, Xero or NetSuite.
- Clicking a row opens a **transaction details card/panel on the right** with comment, receipt, category and an attachment field. The list stays visible. _(panel placement observed)_

**What makes Mercury and Stripe lists readable** _(observed design traits, not stated in the docs)_:

- Amounts **right-aligned in tabular (monospaced) figures**, so decimals line up down the column.
- Money in shown in **green with "+"**, money out in neutral ink (not red). Red is kept for failures.
- Counterparty name in strong text with a muted secondary line (account or method). Short dates without the year unless needed.
- **Status pills**: small, rounded, tinted background with darker text, and a fixed vocabulary (Paid / Open / Overdue / Draft / Void; Succeeded / Pending / Failed / Refunded).
- Generous row height, no zebra striping, hover highlight, the whole row clickable.

**Stripe Dashboard.** Clicking an invoice opens its **details page**. The **actions available depend on status** (edit, add note, resend, download receipt, Charge customer, Change invoice status under the overflow menu). A known gotcha in the docs: the list shows **Pending** while the detail page shows **Open** for the same invoice, a status mismatch to avoid. Payment detail pages carry a **timeline of events** (created → succeeded or failed → refunded), with the raw events and logs below. _(timeline: observed)_

**Ramp.** The design philosophy (VP Design Diego Zaks): automate the common case and **flag only exceptions** for people. Ramp says under 0.07% of transactions needed review in one period. Receipts are matched automatically (90%+), so a person's job is the leftover "missing receipt" queue.

**Xero.** Bank reconciliation puts the statement line on the left and the suggested match on the right, with one OK button per pair. _(from memory)_

**Steal this:**

- **Money list:** `font-variant-numeric: tabular-nums`, right-aligned amounts, currency to the left of the number, "+" and green only for inflow, pills from one fixed vocabulary, and the same pill text in the list and the detail view (avoid Stripe's Pending/Open mismatch).
- **Chart over table, bound to the same filters.**
- **Side-panel detail** for transactions and invoices so you can arrow through rows (J/K) without losing your place. Full page only for editing an invoice.
- An **invoice timeline**: Drafted → Sent → Viewed by client → Reminder sent (by agent) → Partially paid → Paid, with actor avatars.
- Actions depend on status (Send for a draft, Remind and Record payment for an open invoice, Refund for a paid one).
- **Exception queues, not full reviews:** "3 transactions need a category", "2 invoices overdue". Agents clear the rest.
- Reconciliation as a **two-column match** (bank line ↔ ledger entry, suggested match, one key to accept).

Sources: https://mercury.com/blog/updated-transactions-page · https://mercury.com/blog/new-transactions · https://docs.stripe.com/invoicing/dashboard/manage-invoices · https://ramp.com/blog/designing-for-better-finance-partnerships · https://ramp.com/blog/ramp-receipt-automation

---

## 8. E-signing: Documenso, PandaDoc, DocuSign

**Documenso** (open source, a useful reference given Basewyse's AGPL stance):

- **Parallel signing is the default.** Sequential signing is opt-in with an order number per recipient, and **recipients who share a number sign together** at that step.
- Roles include Signer, Approver, Viewer, CC and Assistant (Assistant needs sequential signing). **CC recipients get the document only after everyone has signed.**
- The sender places fields per recipient on the PDF in a step-by-step builder (upload → recipients → fields → send). Each recipient's fields are colour-coded. _(colour-coding observed)_
- Completion **seals** the document: an audit log is finalised, and a signing certificate page lists each recipient's name, timestamps and IP. Status runs Draft → Pending → Completed.

**PandaDoc:** statuses are Draft → Sent → **Viewed** → Completed (plus waiting-for-approval, declined and expired). Signing order routes the document one person at a time and forwards it automatically when each signs, or it goes to everyone at once with the toggle off. An **audit trail** records every status change.

**DocuSign:** envelope with routing order. The signer experience is **guided "Start / Next" tagging**: a sticky arrow jumps to the next required field, with a finish button once all required fields are filled. _(observed; not verified from DocuSign docs this session)_

**Steal this:**

- A **recipient list with order numbers** (equal numbers mean parallel) and roles: Signer, Approver, Viewer, CC-on-completion.
- A **per-recipient colour** carried through the field builder, the recipient list and the status timeline.
- A **status timeline on the contract record:** Created → Sent to A → A viewed → A signed → Sent to B → … → Completed (sealed), with a downloadable certificate. The **Viewed** state matters a lot to agencies.
- Guided signing for the client in the portal: one field at a time, a progress count ("2 of 5 fields"), a big Finish.
- Signed on paper as its own path (you already record this): upload the scan and mark it "Executed on paper", not "0 of 2 signed".

Sources: https://docs.documenso.com/docs/concepts/signing-workflow · https://docs.documenso.com/docs/concepts/recipient-roles · https://docs.documenso.com/docs/users/documents/add-recipients · https://developers.pandadoc.com/docs/document-workflow · https://www.pandadoc.com/features/signing-order/ · https://support.pandadoc.com/en/articles/9714819-review-audit-trail-for-sent-documents

---

## 9. Frame.io (V4) — video review

**Player and comments (V4 feature post):**

- **Comments are anchored to the frame**, and tapping the video drops a comment at a point with pixel precision. The same works on images and PDFs. Comments can carry **drawn annotations** and **file attachments** (for example a reference still for the colourist). Emoji reactions and hashtags (indexed and autocompleted) are supported.
- **Every comment has its own link.**
- Comments can be filtered (has annotation, attachment, reaction…).
- **Keyboard flow:** after you submit a comment, focus goes back to the player so the transport keys keep working, and **starting to type pauses playback.**
- Hovering the timeline scrubs frame previews. The **transport controls sit in the same bottom position for every media type** (video, audio, image, PDF).
- A panel system keeps a mini-player open while you browse the asset grid.

**Version stacks:** drag a new upload onto the old asset to stack it. The stack shows as one card with a version count, and the viewer switches versions (v1, v2, v3) with side-by-side comparison. _(comparison from the legacy docs)_ Premiere uploads stack automatically.

**Shares (V4 merges Review and Presentation links):** a share panel with a **comments on/off toggle**, Grid or Reel layout, a featured field recipients can edit, and **"Show all versions" vs latest only**. Reviewers need no account. There are internal and public comment modes. _(internal/public from the Adobe docs)_

**Status:** the legacy statuses were Approved / In Progress / Needs Review, and setting one notified the project. V4 moved to **custom metadata fields** because people wanted to customise status.

**Steal this:**

- A **video asset record = version stack.** The latest version is shown by default with a v-switcher and compare. Comments belong to a version, and unresolved comments carry forward as a checklist.
- **Timecoded, frame-anchored comments with drawing.** The comment list is sorted by timecode, and clicking one seeks. Typing pauses playback, and submitting returns focus to the player.
- **Client review link from the portal:** no account needed, a comments toggle, latest-only or all versions, and an **Approve / Request changes** button that sets the status and notifies the team.
- Approval status is a field on the version (Needs review → Changes requested → Approved), not a free-floating label.
- One media viewer for video, images and PDF (contracts and designs reuse it).

Sources: https://blog.frame.io/2024/05/28/frame-io-v4-features-player-and-commenting/ · https://help.frame.io/en/articles/9105232-shares-in-frame-io · https://help.frame.io/en/articles/9101068-versioning-in-frame-io · https://help.frame.io/en/articles/9084073-frame-io-v4-legacy-feature-comparison · https://blog.frame.io/2024/04/09/frame-io-version-4-beta-is-here-v4-announcement/ · https://help.frame.io/en/articles/1161479-review-links-explained-for-clients

---

## 10. Agent UX (Linear, GitHub Copilot, Notion, Intercom Fin, Attio)

**Linear: delegate, don't assign.** Giving an issue to an agent sets the agent as **delegate** while the **assignee stays human**: "humans maintain ownership while agents act on their behalf". An **AgentSession** is created automatically on @mention or delegation. Its states are `pending · active · awaitingInput · error · complete · stale`, and **Linear derives the state from the last activity**, so the agent can't misreport it. The agent emits typed **activities**:

- **thought**: reasoning.
- **action**: a tool call shown as "Searching…" → "Searched X", with a result.
- **elicitation**: a question for the person.
- **response**: the final result.
- **error**.

A person's replies are **prompt** activities, and agents can't create those. Thoughts and actions can be **ephemeral**: each is replaced by the next, so the feed doesn't flood. A session can carry a **plan**: a checklist of steps with pending / inProgress / completed / canceled. The agent must acknowledge within **10 seconds** or the session is marked unresponsive. A session can link to the agent's own dashboard.

**GitHub Copilot coding agent.** You assign an issue to Copilot like you would a person. It reacts with 👀, then opens a **draft PR** (always draft) linked from the issue timeline ("Copilot started work…" → **View session**). The session log shows its reasoning, the tools it used and validation runs (tests, linters), plus token use and duration. **Commits are authored by Copilot with the person who started the task as co-author**, and each commit message links to the session log. "Stop session" keeps the commits already pushed. Sessions are listed in an **Agents panel available on every page**, including sessions others started. Follow-up instructions go on the PR, not the issue.

**Notion Custom Agents.** An agent acts with **its own permissions, never inherited** from the creator or the person who triggered it. There are three permission levels for who can use or edit an agent. An **activity log** per agent ("what an Agent did and when") feeds an admin **audit log** filterable by agent, user, date and action type. Admins can see which pages and databases each agent can reach.

**Intercom Fin.** A **"Loop in teammate"** step inside a Procedure pauses Fin at an exact point. A "**Fin requires your decision**" card with a review form appears in the inbox. The teammate approves or rejects, or presses **Take over**, which assigns the conversation to them and stops Fin. Approvals can also come in by API. Handoffs are reported as an outcome ("Procedure Handoff").

**Attio Ask.** It searches calls, notes, email, records and the web, and can draft email and create or update records and tasks. **Every proposed change needs approval before it is written. Decline, and nothing is written.** Workflows: describe the goal, Attio assembles the workflow, you approve it. Research-agent answers are stored as **AI attributes on the record**.

**Steal this:**

- **Assignee (person, accountable) + delegate (agent, doing).** Show both avatars on the task, with the agent's avatar visually distinct (a badge or different shape, not a person's photo).
- **Attribution line on every agent write:** "Sent by Quill · on behalf of Hammad · 14:02 · View session". In the ledger and timelines, the actor is the agent and the principal is the person, as two columns. Git-style co-authorship.
- **Agent session = typed activity feed** (thought / action / question / result / error) with a **plan checklist**, ephemeral progress lines, and state **derived from activity, not self-reported**. "Stop" keeps the work already done.
- **Approvals queue** in the person's inbox (Superhuman-style split): cards that say "Agent wants to: send invoice #104 to Acme (£4,200)" with **Approve · Edit · Reject · Take over**. Irreversible or external actions (sending email, money, signing, publishing to the portal) always queue. Internal drafts don't.
- **Proposals as a diff:** Attio-style suggested field changes shown before/after, with nothing written until accepted.
- Agent permissions are **their own grant**, never inherited, and listed per agent with what they can reach. Every agent action lands in an **audit log** filterable by agent, person, date and action. (In Basewyse terms, agents call the same oRPC procedures under their own principal, so row-level security and the audit apply to them like anyone else.)
- An **Agents panel available everywhere** (like Copilot's) listing running and recent sessions across the workspace, including other people's.
- Collapse agent noise in record timelines by default (as Attio does for automations).

Sources: https://linear.app/developers/agent-interaction · https://linear.app/docs/agents-in-linear · https://linear.app/docs/assigning-issues · https://docs.github.com/en/copilot/how-tos/use-copilot-agents/coding-agent/track-copilot-sessions · https://docs.github.com/en/copilot/using-github-copilot/coding-agent/using-the-copilot-coding-agent-logs · https://github.blog/ai-and-ml/github-copilot/github-copilot-meet-the-new-coding-agent/ · https://www.notion.com/help/custom-agents · https://www.notion.com/help/custom-agents-sharing-and-permissions · https://www.intercom.com/help/en/articles/14468561-human-in-the-loop-approvals-for-fin-procedures · https://attio.com/help/reference/attio-ai/ask-attio/chat-with-ask-attio · https://attio.com/blog/introducing-attio-ai-research-agent

---

## Cross-cutting synthesis for Basewyse

1. **Shell:** left navigator (fixed, resizable, collapsible) · centre collection (one view system for every object) · right contextual inspector or side-peek · bottom or header presence. A minimise toggle that brings the inspector back on selection (Figma).
2. **Keyboard model:** Cmd+K global palette (records, commands, agents, frecency) · Cmd+K on a selection opens that item's action panel · ↵ primary / ⌘↵ secondary · J/K moves through rows while the side panel follows · E done, H snooze · type-to-jump · shortcut hints on every button and palette row.
3. **Performance budget:** ≤100ms everywhere, aim for 50ms. Local cache, optimistic writes, prefetch the next row.
4. **Record page:** header with name, key attributes, primary actions, presence and comments · attribute panel with search · tabs (Overview, Activity, relationship tabs) · a timeline where people are loud and automations and agents are collapsed.
5. **Status everywhere:** fixed vocabularies, rounded tinted pills, the same label in list and detail, and a timeline of state changes with actors (invoices, contracts, video versions, agent sessions).
6. **Comments anchored to things:** a canvas point, a contract field, a video timecode or frame region, an invoice line. Each with its own link and a resolve action.
7. **Agents:** delegate vs assignee, typed session feed with a plan, "on behalf of" on every write, an approvals inbox for anything external, irreversible or financial, their own permissions, and an audit log.
8. **Restraint (Things):** a new item is just a title; fields appear once used; start date separate from deadline; Today / Upcoming / Anytime / Someday as the personal home across every client.
