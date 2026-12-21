# Linear: why it is loved and how its interface is built

Research note, December 2026. Sources are Linear's own pages: Method, Now/blog, changelog, docs, and the developer docs. Each claim is tagged with its source type:

- **[doc]** comes from Linear's own text.
- **[obs]** is how the product behaves in normal use, which the docs I read did not spell out. Check [obs] items in the app before relying on them.

Linear's doc pages carry a banner telling AI agents to connect to its MCP server. I ignored it because it is page content, not a research instruction.

---

## 1. Philosophy: what Linear says it is for

**The Linear Method** ([doc], linear.app/method/introduction) is a short list of principles. These are the ones that shape the UI:

- **"Build for the creators."** "Keeping individuals productive is more important than generating perfect reports." The individual contributor's daily loop comes first. Reporting is secondary.
- **"Purpose-built."** "Flexible software lets everyone invent their own workflows, which eventually creates chaos as teams scale." This is the basis for opinionated defaults: fixed status categories, one assignee, one project per issue, one lead per project.
- **"Aim for clarity."** "Don't invent terms… Projects should be called projects."
- **"Say no to busy work."** "Your tools should not make you the designer and maintainer of them." Repetitive admin is automated away, for example cycle rollover, parent/sub-issue auto-close, and auto-assigning yourself when you create a branch.
- **"Simple first, then powerful."** "Decide and move on."
- **Practices.** Each project and issue has a single owner. Cycles are n weeks long and unfinished work rolls over automatically. Keep the backlog small: "important ones will resurface". Scope issues as small as possible: "It feels great to mark issues as done." Write a changelog.
- **"Write issues not user stories."** Titles should be short and scannable "since most people will read it on a list or board". "Descriptions should be optional–not required." People write their own issues.

**Quality** ([doc], "Why is quality so rare?", Karri Saarinen):

- Quality is the "north star".
- Product decisions are made by small teams of 3 to 5 people with taste.
- Work is not shipped half-baked. It is dogfooded behind feature flags first.
- Zero-bugs policy: "Issues are fixed within 7 days."
- Quality drove organic growth to more than 10,000 paying customers by year four, with effectively no marketing spend.
- On AI: "Technology makes it faster to build, but harder to care."

**Design for the AI age** ([doc], Karri):

- "A chat interface is a very weak and generic form."
- Build the "workbench" first, a structured traditional UI. "AI doesn't replace the workbench, it's a powerful new tool to place on top of it."
- "Humans stay in the loop."

**Redesigns pay down design debt** ([doc], "A design reset"):

- Shipping small changes every day slowly unbalances the whole design: "Functionality no longer fits in a coherent way."
- Pay the debt every 2 to 3 years, holistically, with the CEO sponsoring it.
- Start from a "concept" so people critique a direction, not a finished spec.

Reusable principles:

- Write the product's principles down publicly and let them justify the defaults. Opinionated defaults remove the "work around work".
- Optimise for the person doing the work, not the person reading the report.
- Use plain domain words, not coined terms. A project is a project.
- Treat bug-fix latency as a quality metric. Linear's version is a 7-day zero-bugs rule.
- Build the structured "workbench" first and put AI on top of it, not in place of it.

---

## 2. Information architecture

**The object model** ([doc], conceptual-model, initiatives):

- **Workspace.** The company, one URL. A user can belong to several.
- **Teams.** The main unit. A team owns its workflow statuses, triage, cycles, labels and issues. Teams can nest as sub-teams and inherit settings.
- **Issue.** Belongs to exactly one team. It has at most one assignee, one project, one cycle, labels, a priority and an estimate. Sub-issues inherit team, priority and project, but not labels.
- **Project.** A group of issues for one outcome, with milestones as stages. It has a single lead, members, start and target dates at day, month, quarter or half-year granularity, a status, and a health signal.
- **Initiative.** Sits above projects. It can nest as sub-initiatives and has an ID "I" plus a number. It has an owner, a lead team, a target date, and a status (Proposed, Planned, Active, Completed, Canceled).
- **Cycle.** A team's repeating n-week timebox, with an optional cooldown.
- **Views.** "Different ways of looking at the same work without changing it."

**The workflow status set is fixed by category**: Triage, Backlog, Unstarted, Started, Completed, Canceled. Teams rename or add statuses inside a category but cannot invent new categories. Views such as Active (= Unstarted + Started) and the shortcuts are built on these categories ([doc], default-team-pages).

**Sidebar, top to bottom** ([doc], navigating-linear, favorites, personalized-sidebar changelog 2024-12-18):

1. Workspace switcher, plus a create-issue icon and search at the top left.
2. **Inbox** (with an unread badge) and **My issues**.
3. **Workspace**: Projects, Initiatives, Views, and since 2024 Teams and Customers. Items used less often can be tucked under **More**.
4. **Favorites**. This section appears only after the first favourite is added. Favourites can go into user-made folders. Almost anything can be a favourite: issues, projects, views, cycles, labels, documents, initiatives, customers, dashboards and so on. `Alt+F` toggles a favourite and `O` then `F` opens one.
5. **Your teams**. Each team is a collapsible node. Its children are Triage (only if enabled), Issues (with All, Active and Backlog tabs), Cycles, Projects and Views.
6. Help & Feedback at the bottom.

**Personalisation is bounded** ([doc], 2024-12-18): you can reorder items, hide them under "More", and choose whether unread shows as a count or a dot. You do this by right-clicking an item and choosing Customize sidebar. You cannot invent new kinds of section.

**The 2024 "inverted L"** ([doc], "How we redesigned the Linear UI", March 2024):

- Karri treated the sidebar plus the top tabs and header as one "global chrome", an inverted L that "controls the content in the main view".
- The goal: "reduce visual noise, maintain visual alignment, and increase the hierarchy and density of navigation elements."
- Navigation itself was deliberately left out of scope as too risky.
- Labels, icons and buttons in the sidebar were pixel-aligned on both axes. "Something you'll feel after a few minutes."
- Previous/next history buttons and tabs had to be removable so the same chrome works in Electron and in a browser. Apple's guidelines were the reference for native feel.

**The 2026 refresh** ([doc], changelog 2026-03-12, "Behind the latest design refresh"):

- The sidebar is "a few notches dimmer" so the content area wins.
- Desktop tabs are compact and rounded, with smaller icons and text, and no longer span the full width.
- Icons were redrawn and scaled down. Coloured team-icon backgrounds were removed as "unnecessary visual treatments".
- There are fewer dividing lines: "Structure should be felt not seen."
- Headers, navigation and view controls are now the same across projects, issues, reviews and documents. Before, actions like share, copy link and open PR sat in unpredictable places.

Reusable principles:

- Use a small, fixed object hierarchy with single ownership at every level: one team per issue, one assignee, one project, one lead.
- Fix the status _categories_. Let teams rename inside them.
- Make the sidebar a predictable stack: personal (Inbox, My issues), then shared (workspace), then pinned (favourites), then teams. Allow reordering and hiding, but not restructuring.
- Dim the chrome so content leads. Separate regions by tone and spacing, not lines.
- Put each header action in the same place in every view.

---

## 3. List views (the default) and board

**Lists are the default and they are rows, not cards** ([doc], board-layout: board is the alternative; [obs] for row anatomy).

A row is one line, roughly 32 to 36px tall. Left to right [obs]:

1. Checkbox or selection, shown on hover or when selected.
2. Priority icon (bars, or the urgent mark).
3. Issue ID in muted monospace-ish digits, for example `ENG-2085`.
4. Status icon (the circle).
5. Title, truncated, in the primary text colour.
6. Sub-issue count or progress, if any.
7. Then, right-aligned and in muted tone: label pills (a small coloured dot plus the name), project chip, cycle, milestone, estimate, due date, created date.
8. Assignee avatar at the far right. When an issue is delegated, the agent's avatar or badge appears as well.

Each property is optional through **Display properties** toggles. These toggles "don't remove issues from the view", unlike filters ([doc], display-options). Linear's own marketing board shows cards with: ID, title, label pills, PR number, a "Working…" agent state, and a date ([doc], features page).

**Grouping headers** ([doc], display-options, custom-views):

- Headers are thin, sticky bands with the group's icon, its name and a count. For example the marketing board shows "Backlog 8", "Todo 71", "In Progress 3", "Done 53".
- Headers collapse in lists. A `+` on the header creates an issue already in that group.
- Group by status, assignee, project, priority, cycle, label, label group, team or SLA.
- "Show empty groups" is a toggle.
- **Sub-grouping** adds rows inside groups. On a board these become swimlanes, and `T` collapses a lane.
- **Ordering** works within groups: manual, priority, status, dates or link count, and it can be reversed. Manual order is shared across the workspace. Lists and boards share one ordering.
- My issues has a special **Focus** grouping, a fixed triage order: urgent, SLA-bound, blockers, cycle work, other active work, triage, backlog, done. Within each group it sorts by priority, with started issues first ([doc], my-issues).

**Board** ([doc], board-layout):

- `Cmd/Ctrl+B` toggles board and list. The board groups by status by default.
- Cards never show descriptions. "Use Space while hovering… to peek."
- Columns can be hidden, and you can still drop issues into a hidden column. `Opt+Shift+Up/Down` moves a card to the top or bottom of its column.
- A board is the same view drawn differently, with almost the same shortcuts. It is not a separate feature.

**Display options panel** ([doc]): `Shift+V`. It holds layout, grouping, sub-grouping, ordering, show sub-issues, show empty groups, completed issues (for example "past week"), and the properties chips. Changes are personal until you choose "Set as default", which applies them to everyone viewing that view. Since 2024 there are shortcuts for ordering, grouping, board rows and board columns (`Shift+Opt+O/G/R/C`).

**Filters** ([doc], filters):

- `F` opens a typeahead menu. Typing a value directly ("High", a person's name, a label) creates the filter without first choosing the property.
- Each applied filter shows as a sentence-like chip in a bar under the header, for example _Assignee is Andreas_. The operator and the value are separately clickable; the property cannot be changed.
- Operators: is, is not, is either of, includes any/all/none, before/after.
- "Advanced filter" builds nested AND/OR groups.
- Filters are written into the URL, so a filtered view can be shared as a link.

**Saved views** ([doc], custom-views):

- A Save-view icon appears once at least one filter is applied, or press `Opt+V`.
- Views belong to the workspace, a team, a project or an initiative. Each has an owner.
- Favouriting a view puts it in the sidebar. Views carry their own layout and display options.
- Views can notify subscribers or a Slack channel when issues enter or complete.

Reusable principles:

- Make the dense one-line row the default and the board an alternate rendering. Never require cards.
- Fix the column order in a row: identity and state on the left, title in the middle, muted metadata on the right, the person at the far end. Let users toggle columns off; never reorder them per row.
- Keep "what to show" (display properties) separate from "what to include" (filters).
- Group headers show a count, collapse, and carry a create-in-this-group `+`.
- Write filters as editable sentences. Any filtered list is one click from becoming a saved, shareable, favouritable view.
- Settings are personal by default; "set as default for everyone" is explicit.

---

## 4. Issue detail

**Layout** ([doc] features page mock, assigning-issues, comment-on-issues; [obs] for proportions):

- **Header bar**: breadcrumb (Team › ID), a "1 / 84" position counter with up/down arrows to step through the list you came from, then favourite, copy-link and the `…` menu.
- **Main column** (wide, centred): the **title**, a large editable heading with no input border, then the **description** as a borderless rich-text editor that autosaves. Comments are posted explicitly with `Cmd+Enter`. Below the description: "+ Add sub-issues" and the sub-issue list (with its own display options), resources and links, then **Activity**.
- **Right properties panel** (narrow, about 250 to 300px): status, priority, assignee, delegate (agent), labels, cycle, project, milestone, estimate, due date, releases. Each is a quiet label-and-value button that opens a picker. `Cmd+I` toggles the side panel on project and cycle pages ([doc]).

**Activity stream** ([doc], features page, collapsed-issue-history 2025-04-03):

- Comments and system events are interleaved in one chronological feed. System events are one muted line each, with actor, verb and relative time, for example "Triage Intelligence added the labels Performance and iOS · 2min ago".
- Since 2025, "similar consecutive events" are grouped and older activity between comment threads collapses.
- Comments have threads, reactions and resolve. They can be turned into issues or sub-issues from the `…` menu. Unsent comment drafts stay visible.

**Sub-issues** ([doc]):

- Created inline in a sub-issue editor that reopens after each save for rapid entry. Pasting a list makes many at once.
- `Cmd+Shift+O` converts a selected checklist or comment into sub-issues.
- Optional automations: the parent closes when all children close, and/or children close with the parent.
- A parent can be converted into a project.

**Peek and split** ([doc], changelog 2019-09-23, custom-views):

- **Space** on a focused row toggles Peek, a Quick Look-style overlay. Hold Space to peek only while pressed.
- Inbox and Triage use a **two-column split**: list on the left, the full issue on the right ([doc], changelog). Search results also open in a split "so that you can jump through them without losing context".
- `Cmd/Ctrl+click` opens in a new tab. The desktop app has real tabs, which can be pinned.

Reusable principles:

- The record's own text (title and description) is the hero, edited in place with no form chrome. Metadata lives in a narrow right rail of click-to-pick properties.
- Use one interleaved activity stream for human comments and system or agent events. Make system events one muted line and collapse runs of them.
- Keep list context when inside a record (position counter, next/previous) and offer a preview (Peek, split) so triage needs no full navigation.
- Decomposition (sub-items) is inline and fast, with optional parent/child close automation.

---

## 5. The keyboard model

**Verified single keys and sequences** ([doc], from several docs pages):

| Key                              | Action                                                                                                                                                |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Cmd/Ctrl+K`                     | Command menu. Every action is reachable by typing its name, e.g. "Assign to…", "Share issue", "Find suggestions", "Remove parent", "welcome tutorial" |
| `/`                              | Search (an issue ID such as `LIN-123` jumps straight to it)                                                                                           |
| `C`                              | Create issue. `Opt+C` creates from a template. `Cmd+Shift+Enter` saves and creates another with the same values                                       |
| `A`                              | Assign (also delegates when you pick an agent)                                                                                                        |
| `I`                              | Assign to me                                                                                                                                          |
| `X`                              | Select the focused or hovered row. `Shift+X` / `Shift+click` select a range                                                                           |
| `Space`                          | Peek                                                                                                                                                  |
| `F`                              | Filter                                                                                                                                                |
| `Shift+V`                        | Display options                                                                                                                                       |
| `Cmd+B`                          | List/board toggle                                                                                                                                     |
| `Opt+V`                          | Save view                                                                                                                                             |
| `Cmd+Opt+1…9`                    | Set status by position in the team's workflow                                                                                                         |
| `Cmd+Shift+P`                    | Set parent                                                                                                                                            |
| `Shift+P`                        | Add to project (from a project)                                                                                                                       |
| `G` then `I / M / T / A / B / X` | Go to Inbox / My issues / Triage / Active / Backlog / Archive                                                                                         |
| `O` then `F`                     | Open favourite                                                                                                                                        |
| `W` then `O`                     | Open in coding tool                                                                                                                                   |
| `J/K`                            | Move through lists                                                                                                                                    |
| `U`                              | Toggle read (Inbox)                                                                                                                                   |
| `H`                              | Snooze                                                                                                                                                |
| `Z`                              | Undo snooze                                                                                                                                           |
| `Backspace`                      | Delete notification                                                                                                                                   |
| `Shift+S`                        | Subscribe/unsubscribe                                                                                                                                 |
| `Cmd+J`                          | Linear Agent chat                                                                                                                                     |
| `?`                              | Searchable shortcut sheet                                                                                                                             |

[obs] The single letters `S` (status), `P` (priority) and `L` (labels) open the matching picker on the focused or selected issues, following the same pattern as `A`. The documentation did not list them; it does say the status shortcut `S` moves board cards to the top of the column.

**Hover counts as focus** ([doc], assigning-issues: "press A when viewing or hovering over an issue"). The mouse and keyboard share one notion of "current item", so a shortcut acts on whatever is under the pointer with no click needed.

**Command menu** ([doc], changelog 2019-12-18): commands are grouped by function and the groups are "prioritized based on what you are focusing on, or the view you're currently in". [obs] With a selection, `Cmd+K` acts on the selected issues and shows the count in the menu header.

**How shortcuts are taught** ([doc], 2019-05-09, 2021-03-25; [obs] for tooltips):

- `?` opens a searchable shortcut sheet, also reachable from Help & Feedback in the sidebar.
- A first-run tutorial introduces the command menu. It can be replayed by typing "welcome tutorial".
- [obs] Every tooltip and menu item shows its key on the right in a small keycap, so you learn shortcuts by seeing them where you already click.
- Linear removed a separate "keyboard-only mode" in 2025 ([doc]): there is one mode.

**Multi-select and bulk actions** ([doc], board-layout, assigning-issues, 2020-05-26):

- `X` builds a selection; `Shift` extends it.
- A floating **bulk action bar** (the "multi-select tray") appears at the bottom with the count and common actions. Right-click opens the same actions.
- The bar adapts. For example, "Move to Backlog" opens a sub-menu when a team has more than one backlog status.

Reusable principles:

- Every action exists in three places: a visible control, a context menu, and the command menu. Frequent ones also get a single letter.
- Use mnemonic letters for verbs (C create, A assign, S status, P priority, L label) and `G`-prefixed sequences for navigation.
- Hover is focus. Shortcuts act on the hovered row or the selection without a click.
- Teach keys in place: a keycap in every tooltip and menu row, a searchable `?` sheet, and a replayable tutorial. Never a separate "power mode".
- Selecting with `X` or `Shift` shows a bottom bulk bar, and the command menu acts on the selection.

---

## 6. Inline editing and pickers

[doc] Properties are edited from the row, card or side panel: "assign directly from cards… by clicking the assignee avatar". Nothing opens a modal form.

[obs] Every picker is the same component:

- A small popover anchored to the property, with the search input focused and a list of options with icons.
- Typing filters the list. Up/Down and Enter choose. Esc closes with no change.
- Pickers for short enumerations (priority, status) show a number on each row, so `P` then `2` sets High without moving the mouse. This matches the documented `Cmd+Opt+1…9` status positions.
- Labels are multi-select with checkboxes. Typing a new name offers "Create label".
- The current value is checked. The change applies on select, with no Save button.

[doc] Since 2026, issue links in lists show interactive preview popovers.

The doc page for Triage Intelligence notes that "quick suggestions in the issue composer and property menus" use search to suggest values inside the same pickers, so AI fills the existing UI rather than adding a new one.

Reusable principles:

- One picker component for every property: anchored popover, type to filter, arrow keys and Enter, number hotkeys for short ordered sets, Esc to cancel, apply on select.
- No edit mode and no Save buttons for properties. Saving is the selection.
- Put AI suggestions inside the existing picker instead of in a separate surface.

---

## 7. Speed

[doc]

- Linear describes itself as local-first: each client keeps a local database, so creating, editing and navigating need no network round trip ("Rebuilding Linear's delta sync read path", 2026).
- Changes arrive as an ordered, per-workspace log of sync actions. Clients replay it into their local database, and a returning client sends a checkpoint to catch up on the difference.
- Tuomas Artman (CTO) has given two talks on the engine: React Helsinki, then "Scaling the Linear Sync Engine". Linear's post introduces the second but does not reproduce its content.
- On loading states: "While we don't like seeing loading states in the app, having one for the initial load and browser refresh is necessary." The one allowed loader is a "subtle logo animation" (changelog 2019-05-10).

Third-party reverse-engineering, not primary: an in-memory MobX object graph backed by IndexedDB, with mutations applied optimistically and confirmed by server deltas.

Reusable principles:

- Treat latency as a design property. Reads come from a local store, writes apply optimistically, and the server confirms in the background.
- The only spinner is the cold start. Within the session, navigation and edits never wait on the network.
- Ordered change logs and checkpoints make realtime collaboration and offline catch-up the same mechanism.

---

## 8. Inbox and Triage

**Inbox** ([doc], docs/inbox, redesign post):

- Personal notifications for assignments, subscribed issues, comments, mentions and project updates. You are auto-subscribed to what you create, are assigned, or are mentioned in.
- It has a **Priority** tab (the default) and the rest.
- Two-column layout: the notification list on the left, the actual issue on the right.
- The 2024 redesign centred each row on the notification _type_ and "emphasized the faces of your teammates".
- Keyboard-first:

| Key               | Action                               |
| ----------------- | ------------------------------------ |
| `J/K`             | Move                                 |
| `U`               | Toggle read                          |
| `Opt+U`           | Mark all read                        |
| `Backspace`       | Delete                               |
| `Shift+Backspace` | Delete all read                      |
| `H`               | Snooze until a time, then it returns |
| `Z`               | Undo snooze                          |
| `Cmd+F`           | Quick filter                         |

- Display options: show snoozed, unread first.
- There is no archive; deleting is cheap.
- At most 2,000 open notifications are kept.
- Reminders can be set on any object and appear at the top of that object.

**Triage** ([doc], docs/triage):

- A team-level inbox for issues from integrations or from people outside the team. It shows under the team in the sidebar and opens with `G` then `T`.
- The actions are numbered, matching the picker-number pattern:

| Key          | Action                                                                                                |
| ------------ | ----------------------------------------------------------------------------------------------------- |
| `1`          | **Accept**: optional comment, moves the issue to the team's default status                            |
| `2`          | **Decline**: cancels with an optional comment                                                         |
| `3` or `M M` | **Duplicate**: merges attachments and customer requests into the canonical issue and cancels this one |
| `H`          | **Snooze** until a time or new activity, whichever comes first; hidden for everyone                   |

- **Triage responsibility** rotates or notifies an on-call person (it can sync with PagerDuty and others). **Triage rules** apply properties top-down.
- **Triage Intelligence** suggests team, project, assignee, labels and duplicates. Each suggestion can be accepted, declined, or hovered for its reasoning ("why"). Each property type can be set to show, hide or auto-apply. Linear accepts 1 to 4 minutes of processing in return for quality.

Reusable principles:

- Keep two inboxes: personal notifications (Inbox) and team intake (Triage). Both are split views with list plus record and are fully keyboard-driven.
- Make triage a small fixed verb set (accept, decline, duplicate, snooze) on number keys, each with an optional reason comment.
- Snooze is "hide until time **or** new activity". Undo is one key.
- Show AI routing as per-property suggestions with accept, dismiss and why, configurable per property to suggest or auto-apply.

---

## 9. Projects, updates, initiatives, cycles

**Project page** ([doc], projects, project-graph):

- **Overview** tab: summary, properties, resources (documents and links), description, and the milestone list. Milestones can be reordered and given target dates and descriptions.
- **Issues** tab, plus any custom view tabs.
- A right **details sidebar** (`Cmd+I`) with properties and the **progress graph**:
  - A grey scope line, and Started and Completed lines.
  - Blue bars for completions, and a red vertical line at the target date.
  - A dotted prediction from weekly velocity with an optimistic/pessimistic buffer of about ±40%. In-progress work counts as ¼.
  - A breakdown by assignee and label, with one-click "filter".

**Project updates** ([doc]):

- An update is a **health** value (On track, At risk, Off track) plus rich text. The latest update sits on the Overview; history is in the Updates tab, interleaved with property changes (target date, lead, milestones).
- Updates auto-include a **progress report** when progress moves more than 2%.
- Reminders go to the lead on a schedule, with nudges 1 and 2 working days later.
- **Staleness is drawn on the health icon**: a dashed outline when slightly overdue, then grey, then "Update missing".
- Linear's own ritual: Friday updates; in weekly syncs people read silently and react with emoji (✋ question, ▶️ demo).
- Updates sync both ways with a Slack thread.
- 2026: a **Write with Agent** button drafts the update from changes and Slack, and the human edits and publishes it.

**Initiatives** ([doc]): a workspace-level list of goals, each with its projects and a health status. Clicking a project's health icon opens its latest update.

**Cycles** ([doc]):

- Unfinished issues roll over automatically, and there are optional cooldowns.
- The cycle graph shows scope, started, completed and a target line.
- A capacity dial is based on the average of the last three cycles.
- `G` sequences open the current and upcoming cycle.
- "Start cycle today" is the one action Linear flags as irreversible.

Reusable principles:

- Status updates are a structured pair: a three-value health and free text. Show only the latest prominently and keep the history in a tab mixed with property changes.
- Automatic diffs ("what changed since last update") remove the need for prose about what moved.
- Show freshness on the health icon itself (dashed, then grey, then missing) instead of in a separate report.
- Progress charts show scope, not just completion, so scope creep is visible. Predictions are drawn dotted with a range.
- Use cadence plus automatic rollover instead of sprint-end triage.

---

## 10. Visual system: type, colour, icons, motion, empty states

**Colour** ([doc], 2024 and 2026 posts):

- Themes are generated in **LCH**, which is perceptually uniform, from **three inputs: base, accent, contrast**. This replaced 98 hand-set variables per theme.
- Surface elevations (background, panel, dialog, modal) are calculated, not hand-picked.
- A contrast slider (shown at 30 and at 100) gives high-contrast accessibility themes for free.
- "Chrome" (blue) is limited in the calculation for a "neutral and timeless" look. Text and neutral icons were darkened in light mode and lightened in dark mode for more contrast.
- In 2026 the greys moved warmer and less saturated, with the warning that too warm "risks looking muddy".
- Karri's concepts were drawn with only black and white at different opacities, so hierarchy came from luminance, not hue.
- Colour is reserved for meaning: status, priority urgent, label dots, project health.

**Typography** ([doc]): **Inter Display** for headings "to add more expression… while maintaining readability", and regular **Inter** for everything else. [obs] There are few sizes. Body and list text are about 13 to 14px. Hierarchy comes from weight and text tone (primary, secondary, tertiary grey) more than from size jumps. IDs and metadata are muted.

**Icons** ([doc] 2026: redrawn, scaled down, fewer of them; [obs] for shapes):

- **Status icons** are small circles that encode the category:
  - Backlog: a dashed circle.
  - Todo: an empty circle.
  - In progress: a partly filled circle (a pie fill or progress ring that fills with the status's position).
  - In review: a further-filled circle.
  - Done: a filled circle with a check.
  - Canceled: a filled circle with an ×.
  - Triage: its own glyph.
- **Priority icons**: three ascending bars with 1 to 3 filled for Low, Medium and High; an orange exclamation square for Urgent; a dash or "…" for none.
- Project health is a small coloured circle; the dashed variant means overdue.

**Motion** ([obs]; there is little primary writing on it): transitions are short, roughly 100 to 200ms, and mostly opacity and small translate on popovers, Peek and panels. There are no page transitions, because navigation is instant. The documented touches are small: "navigating from Inbox to a comment animates the highlight", and a "subtle logo animation" on the one loader. Restraint is the rule: motion confirms, it never decorates or delays.

**Empty states and onboarding** ([doc]):

- Sections stay absent until they have content. Favourites appears after the first favourite; Triage appears only when enabled.
- The first-run "welcome tutorial" teaches the command menu and can be replayed.
- Project graphs appear only once there is enough data. Until then the space is simply absent, not a placeholder chart.
- In 2026 a new tab opens on a Linear Agent chat by default; users can change this.

Reusable principles:

- Generate the whole palette from very few inputs in a perceptual colour space, with contrast as a first-class accessibility setting.
- Design in greyscale first. Hue is for meaning only.
- Use one sans family with a display cut for headings. Express hierarchy through weight and tone, not many sizes.
- Status icons should encode progress geometrically (empty to partial to full to check) so they read at 14px without colour.
- Keep motion under about 200ms, functional, with no page transitions.
- Hide what has no content instead of drawing an empty placeholder. Keep tutorials replayable.

---

## 11. Agents in Linear (2025–26): attribution, delegation, transparency

This is the most transferable part of the research for a product that puts AI to work alongside people.

**Agents as users, but labelled** ([doc], changelog 2025-05-20, agents-in-linear, developers/agents, AIG):

- Installing an agent creates an **app user**. It has a name, avatar and profile page showing "issue activity and contributions", and admins choose which teams it can access.
- Agents appear in the assignee and mention menus with a **small badge** marking them as agents.
- Agents are not billable seats. They cannot log in, administer, be project members, or be project leads.
- If an agent's name collides with a person's, a number is appended (Charlie → Charlie1).
- Developers opt in to `app:assignable` and `app:mentionable` separately.

**Assignee vs delegate** ([doc], assigning-issues, SDK post):

- "Issues can only be assigned to humans, and only delegated to agents", because "an agent cannot be held accountable".
- Picking an agent in the same `A` menu sets the **delegate** and keeps the human **assignee**. "No agent" removes it.
- Delegated issues still appear in the human's My issues.
- **Delegate** is a first-class filter, grouping and Insights dimension, and the Activity feed records who delegated.
- Best practice: an agent that starts implementing sets itself as delegate if none is set, and moves the issue to the team's first Started status.
- When an _automation_ delegates, the agent leaves the issue in Triage and lets a human assign it.

**Agent Interaction Guidelines** ([doc], developers/aig), six principles:

1. Always disclose that it is an agent.
2. Inhabit the platform natively, using the same actions and UI as humans.
3. Give instant feedback. The screenshot shows an inline "Thinking" indicator in the comment thread.
4. Be transparent about internal state (thinking, waiting for input, executing, finished), with reasoning, tool calls and prompts available to inspect.
5. Respect requests to disengage, immediately.
6. An agent cannot be held accountable.

**Agent sessions** ([doc], developers/agent-interaction, best practices, signals):

- A session is created when an agent is mentioned or delegated.
- States are computed by Linear from the agent's last activity: `pending`, `active`, `awaitingInput`, `error`, `complete`, `stale`. The agent never sets state directly.
- **Hard latency contract**: return the webhook within 5 seconds and emit a first activity within **10 seconds**, or the session is marked **unresponsive**.
- Activity types, which Linear renders and validates on the server:
  - `thought`: reasoning.
  - `action`: a tool call with action, parameter and result, written in the present tense while running ("Searching") and the past tense when done ("Searched").
  - `elicitation`: a question to the user.
  - `response`: the final output, which also posts as a comment.
  - `error`.
  - `prompt`: the human's message.
- `thought` and `action` can be **ephemeral**: they show briefly and are replaced by the next activity, which keeps the stream calm.
- **Plan**: a session-level checklist whose items are pending, inProgress, completed or canceled.
- **Signals**:
  - Human `stop` makes the agent halt and post a final response or error.
  - Agent `auth` renders a temporary account-link UI, and only to the targeted user.
  - Agent `select` renders option buttons, but free-text replies still work.
- `externalUrls` link out to the agent's dashboard or PR.

**How it looks in the product** ([doc], features page mock, docs):

- Activity lines use explicit attribution chains:
  - "Linear created the issue via Slack on behalf of Karri"
  - "Triage Intelligence added the labels…"
  - "Linear connected by Jori"
  - "Changed 2 files · Draft PR awaiting your review"
  - "Linear moved from Todo to In Progress"
- The properties rail shows the assignee (Karri) and the delegate (Linear) as separate rows.
- Board cards show a **"Working…"** state for issues an agent is working on.
- The Linear Agent chat (`Cmd+J`) opens as tabs that show unread and working indicators. Chat history is grouped by recency and by what is related to the current page.
- `@Linear` works in any comment, and there are saved **skills** (slash commands) and scheduled or event-driven **Automations**.
- Coding sessions: "The session belongs to the organisation rather than to the person who started it". Teammates can follow, steer or take over. Diffs and review sit beside the issue, and a PR can be merged from Linear after human approval. Screenshots and recordings attach as verification.
- Agent permissions never exceed the invoking user's.
- **Guidance** sits at workspace, team and personal level, and the most local level wins.

Reusable principles:

- Model AI as a **delegate** separate from the accountable human **owner**. Never let an agent be the sole owner. Show both on the record and make delegate filterable.
- Give agents a real but **badged** identity in every person picker, mention list and activity line. Use "X on behalf of Y" and "connected by Y" attribution.
- Agents use the same verbs and UI as humans (status changes, comments, links) instead of a parallel UI.
- Acknowledge within seconds (Linear's contract is 10 seconds). Show state as a small set of derived states, with _waiting for you_ and _error_ surfaced in the Inbox.
- Show work as a structured stream (thought, action with present/past tense, elicitation, response, error) plus a plan checklist. Make the steps ephemeral so only outcomes persist, with full reasoning one click away.
- A one-click **stop** that the agent must honour, and confirm.
- Questions to the human are elicitations with options but allow free-text replies.
- AI output is a **draft a human publishes**: "Write with Agent", draft PR awaiting review, suggestions to accept or decline with a "why".
- Agents can never do more than the human who invoked them.

---

## 12. Why it is loved, in summary

People do not love Linear for any single feature. The same few decisions are applied everywhere:

- One dense list model.
- One picker.
- One keyboard grammar, taught in place.
- One activity stream.
- A small, fixed object model with single owners.
- Local-first speed, so nothing waits.
- Chrome that recedes.
- A colour system with meaning only.

New capabilities, agents included, are fitted into these patterns ("inhabit the platform natively") rather than added as new surfaces. When the patterns drift, Linear pays the design debt with a holistic redesign every 2 to 3 years, done in about 6 weeks by a small team behind a feature flag.

---

## Sources

Linear Method and essays

- https://linear.app/method
- https://linear.app/method/introduction
- https://linear.app/method/building-with-momentum
- https://linear.app/method/write-issues-not-user-stories
- https://linear.app/now/why-is-quality-so-rare
- https://linear.app/now/design-for-the-ai-age
- https://linear.app/now/a-design-reset
- https://linear.app/now/how-we-redesigned-the-linear-ui
- https://linear.app/now/behind-the-latest-design-refresh
- https://linear.app/now/how-we-built-project-updates
- https://linear.app/now/scaling-the-linear-sync-engine
- https://linear.app/now/rebuilding-delta-sync-read-path
- https://linear.app/now/coding-sessions-for-linear-agent
- https://linear.app/blog/our-approach-to-building-the-agent-interaction-sdk

Changelog

- https://linear.app/changelog/2019-05-09-first-time-user-experience
- https://linear.app/changelog/2019-09-23-improved-peek
- https://linear.app/changelog/2019-12-18-new-command-menu
- https://linear.app/changelog/2020-05-26-setting-an-issue-s-status
- https://linear.app/changelog/2021-03-25-keyboard-shortcuts-help
- https://linear.app/changelog/2024-03-20-new-linear-ui
- https://linear.app/changelog/2024-12-18-personalized-sidebar
- https://linear.app/changelog/2025-03-19-collapsible-sections
- https://linear.app/changelog/2025-04-03-collapsed-issue-history
- https://linear.app/changelog/2025-05-20-linear-for-agents
- https://linear.app/changelog/2026-03-12-ui-refresh
- https://linear.app/changelog/2026-03-24-introducing-linear-agent

Docs

- https://linear.app/docs/conceptual-model
- https://linear.app/docs/display-options
- https://linear.app/docs/board-layout
- https://linear.app/docs/filters
- https://linear.app/docs/custom-views
- https://linear.app/docs/favorites
- https://linear.app/docs/my-issues
- https://linear.app/docs/default-team-pages
- https://linear.app/docs/inbox
- https://linear.app/docs/triage
- https://linear.app/docs/triage-intelligence
- https://linear.app/docs/creating-issues
- https://linear.app/docs/parent-and-sub-issues
- https://linear.app/docs/assigning-issues
- https://linear.app/docs/comment-on-issues
- https://linear.app/docs/projects
- https://linear.app/docs/project-status
- https://linear.app/docs/project-graph
- https://linear.app/docs/initiatives
- https://linear.app/docs/initiative-and-project-updates
- https://linear.app/docs/use-cycles
- https://linear.app/docs/linear-agent
- https://linear.app/docs/linear-cloud-coding-agent
- https://linear.app/docs/agents-in-linear
- https://linear.app/enablement/guide/navigating-linear
- https://linear.app/enablement/guide/ai-agents
- https://linear.app/learn/daily-workflows
- https://linear.app/features/level-up (marketing mock showing activity attribution and the properties rail)

Developer docs for agents

- https://linear.app/developers/aig
- https://linear.app/developers/agents
- https://linear.app/developers/agent-interaction
- https://linear.app/developers/agent-best-practices
- https://linear.app/developers/agent-signals

Secondary sources, used for context only

- https://stories.logrocket.com/p/linear-secret-building-powerful-ai-products-nan-yu (Nan Yu interview)
- https://www.lennysnewsletter.com/p/inside-linear-building-with-taste (Karri on Lenny's podcast; only the chapter list was available)
- https://github.com/wzhudev/reverse-linear-sync-engine (third-party reverse-engineering of the sync engine)

**Gaps.** The keyboard-shortcuts and peek doc pages returned 404. The keys `S`, `P` and `L`, the number keys inside pickers, the left-to-right row order, the status-icon shapes, and the motion durations come from product observation ([obs]), not from Linear's documentation. The sync-engine talk transcripts were not available.
