# Basewyse interaction model

This is the UX spec the UI build works from. It says how the app is structured and how it is used: the shell, the keyboard, the list and detail patterns, how agents appear, and what each core page holds and why. The visual layer (tokens, glass, logo) is in [the glass and mono decision](../decisions/2026-12-05-glass-mono-look.md) and [ADR 0013](../adr/0013-liquid-glass-on-every-platform.md); section 2 below adds what this review changed in it.

- **Prototypes:** the Doop canvas "Basewyse — interaction model" (`doop.design/c/dKnSQDENhJ`), one frame per screen, built from the components named here, on pretend data (the agency "Northlight" and its clients are made up).
- **Research behind it:** [research/linear.md](research/linear.md) and [research/figma-and-others.md](research/figma-and-others.md). Claims there are tagged `[doc]` (from the vendor's own pages) or `[obs]` (observed behaviour).
- **Why this exists:** Hammad rejected the earlier UI's structure: "cards everywhere", "cards in a grid with no hierarchy", "lists thrown everywhere", "pretty but not functional". He asked for what Linear has: the page structure and the way you use it, not its tokens. Then, seeing the first prototypes, he asked that it not be a Linear clone: keep the glass, add colour for agents, and have elements of its own (section 2).
- **Usability findings it answers** are cited as S1-xx from [the first usability session](../decisions/2026-12-05-usability-session-1.md).

## 1. Principles

Each principle is a rule the build can be checked against.

1. **Hierarchy comes from type and position, never from boxes.** One weight of title per page, muted secondary text, alignment in fixed lanes, whitespace between groups. A box is allowed only for something that floats (menu, peek, command menu, sheet, toast) or for the one paper document on a page (an invoice, a contract, an email about to be sent). No card grids. No card per list item.
2. **Collections are lists of one-line rows.** A board is the same list drawn in columns, used only where columns are the work (deal stages, production stages). A table is the same list with header labels, used for money.
3. **Every object opens into the same detail layout:** a reading column (title, body, sub-items, activity) and a properties rail on the right. The rail is where "every context it has so I can make a decision" lives (S1-07).
4. **Everything links to everything** (S1-11, S1-12, S1-18). Every object has a key and a parent chain shown as a breadcrumb, can be referenced from any text, and lists what references it.
5. **Keyboard first, mouse equal.** Every action is in three places: a visible control, the right-click menu, and the command menu. Frequent ones get a single key. Hover counts as focus, so a key acts on the row under the pointer.
6. **Teach keys where people already click.** Every tooltip, menu row and command shows its key in a keycap. `?` opens a searchable sheet. There is no separate "power mode".
7. **Nothing waits.** Changes apply at once and the server confirms in the background; navigation reads from a local store. The only loading state is the first load. A closing or destructive change shows an Undo toast (S1-02).
8. **Opinionated defaults, few settings.** Fixed status categories, one way to do each thing, sensible grouping and order per view. A person can change a view's display for themselves; making it the default for everyone is an explicit step.
9. **Agents are teammates you can see.** They appear wherever a person could, in purple, always saying whose agent they are. A person stays accountable; the agent works. Anything that reaches a client, signs, posts to the ledger, pays or deletes waits for a person's yes, shown as exactly what will happen.
10. **The composer is quiet.** It shows up as one-line suggestions in place, accepted with one key, and as the "Ask" mode of the command menu. It never takes a panel of its own on ordinary pages (Hammad: right weight).

## 2. Visual identity: what makes it Basewyse, not Linear

The structure is Linear's discipline. The look must not be. Hammad, on the first prototypes: the UX is "amazing", but "the UI feels cloned"; "you dropped the glass look"; "have some creativity, some unique element"; it is "too plain / grey".

- **Glass, layered.** The app sits on the soft field (the neutral radial glows from the glass and mono decision). The sidebar is clear glass on the field; the main pane is a frosted glass sheet with a highlight on its top edge, floating with a gap around it; the properties rail and the peek are a more solid glass layer inside it. Menus, the command menu and toasts are the strongest glass. Depth comes from these layers, not from boxes inside the page.
- **Capsules.** Tabs, view switches, filter chips and the key-hint dock are round capsules, Liquid Glass style. Rows stay flat.
- **Purple is the agents' colour.** `agent` (about `#7a5af8`, lighter in dark mode) marks anything an agent did, is doing or proposes: the agent chip, agent lines in activity, composer suggestions, the "proposed by an agent" approval mark, agent-done counts in reports. Nothing else is purple. Status colour stays green, amber and red; ink and white lead everything else.
- **Signature elements**, to be refined on the canvas:
  - **The thread:** the breadcrumb is a glass capsule showing the object's chain (Client › Programme › Project › Task), each step with its glyph; each step opens a menu of its siblings. It is the app's answer to "where am I and what is this part of".
  - **The key dock:** a small floating glass capsule at the bottom of each page showing the three or four keys that matter here (J K move, E done, ⌘K). It replaces Linear-style plain hint text and fades after a person has used those keys a few times.
  - **Paper moments:** the one thing a decision is about (the email an agent will send, the invoice, the contract) is shown as paper on the glass, so the eye goes there first.
  - **Big numerals for money:** totals are large Geist Mono figures, never a KPI tile.

## 3. Objects and references

- **Keys.** Task `#214`, project `P-31`, programme `PRG-4`, invoice `INV-0042`, deal `D-17`, document `DOC-88`, approval `APR-12`. Clients and contacts by name. Keys show in muted mono at the start of a row.
- **References.** In any text (task notes, comments, chat, project updates): `@` mentions a person or agent, `#` links any object by key or title. A reference shows inline as a chip: glyph, key, title. Hover shows a card with the object's header and three properties; click opens; Cmd-click peeks. A pasted Basewyse link becomes a chip.
- **Backlinks.** Every object's rail ends with "Mentioned in", and its activity shows where it was referenced.
- **Parent chain.** Every object shows its chain in the header (the thread). Client pages, project pages and tasks link both ways, and the channel of a project or client is one click from its page and back.

## 4. Shell and navigation

```
┌ field (soft glows) ──────────────────────────────────────────────────────────┐
│ sidebar (clear glass)   ┌ main pane (frosted glass, 22 px corners) ────────┐ │
│ ▣ Northlight ▾  ⌕  ✎    │ thread (breadcrumb) · view capsules · ⋯  actions │ │
│ Inbox            7      │                                                  │ │
│ My work         12      │  list / board / page          ┌ rail or peek ──┐ │ │
│ ─ dashboard pages ─     │                               │ (solid glass)  │ │ │
│  This week              │                               │                │ │ │
│  Clients        18      │                               └────────────────┘ │ │
│  …                      │               ( J K move · E done · ⌘K )  dock   │ │
│ ─ Pinned ─              └──────────────────────────────────────────────────┘ │
│ ◯ Hammad ▾                                                                   │
└──────────────────────────────────────────────────────────────────────────────┘
```

- **Top left:** the agency's logo and name, which is also the dashboard switcher (decided), then Search (`/`) and New (`C`), always in the same place.
- **Inbox and My work** sit above every dashboard's pages and never move, whichever dashboard is open. They are personal. Their counts are quiet numbers; the Inbox count is the only bold one, and only for items that need you.
- **The dashboard's pages** follow (decided: ordered pages, saved views and links). Then **Pinned**: any object or view a person stars (`⌥F`).
- **Profile menu** at the bottom holds sign out, theme and settings (S1-24). There is no "Live" pill; a quiet "Reconnecting…" appears only when offline (S1-23).
- **Header of every page:** the thread on the left; view capsules (for example Board · List, or Work · Money · Documents · Chat · Activity on a client); the page's one primary action on the right, with its key. Header actions sit in the same place on every page.
- `[` collapses the sidebar. Esc goes back out of a peek, menu or page in that order.

## 5. Keyboard

Single keys act on the focused or hovered row, the selection, or the open object.

| Key                                      | Action                                                                                |
| ---------------------------------------- | ------------------------------------------------------------------------------------- |
| `⌘K`                                     | Command menu: go anywhere, run any action, ask the composer                           |
| `/`                                      | Search                                                                                |
| `C`                                      | New (of the kind in view; on a project, a task; on a client, a project)               |
| `S` `P` `A` `D` `L`                      | Status, priority, assignee (or delegate an agent), due day, labels: opens that picker |
| `I`                                      | Assign to me                                                                          |
| `M`                                      | Move to project or programme                                                          |
| `E`                                      | Done (Inbox item done; task done, with Undo)                                          |
| `H`                                      | Snooze until… (Inbox)                                                                 |
| `R`                                      | Remind (client, invoice) / rename where nothing is remindable                         |
| `X`, `Shift+X`, `⌘A`                     | Select, extend, select all; a bulk bar appears                                        |
| `Space`                                  | Peek; hold to peek only while pressed                                                 |
| `Enter`, `Esc`                           | Open, back                                                                            |
| `J` `K` (or arrows)                      | Move through the list; inside an object, previous and next of the list you came from  |
| `F`                                      | Filter                                                                                |
| `Shift+V`                                | Display options (layout, group, order, properties)                                    |
| `⌘B`                                     | List / board                                                                          |
| `⌥V`                                     | Save the current filters as a view                                                    |
| `A` (on an approval)                     | Approve; `Shift+D` decline with a note                                                |
| `Tab`                                    | Accept a composer suggestion; `Esc` dismisses it                                      |
| `⌘Enter`                                 | Send a comment, save a form                                                           |
| `⌘Z`                                     | Undo                                                                                  |
| `G` then `I` `M` `W` `C` `P` `F` `S` `D` | Go to Inbox, My work, This week, Clients, Projects, Finance, Sales, Documents         |
| `O` then a letter                        | Open a pinned item                                                                    |
| `?`                                      | All shortcuts, searchable                                                             |

**Pickers** are one component everywhere: a small popover anchored to the property, search focused, options with glyphs, number keys for short ordered sets (`P` `2` sets High), Enter applies, Esc cancels, the current value ticked. No Save buttons for properties.

## 6. Command menu and composer

- One box, opened with `⌘K`. With a selection or an open object, the header says what it acts on ("Acting on #214" or "3 tasks") and that object's actions come first, then Go to, then Ask.
- Each row shows its key on the right, so the menu teaches shortcuts.
- Typing a sentence, or `Tab` from any query, asks the composer. It answers in place, or proposes actions as a checklist the person ticks and confirms. Proposed client-facing, signing, ledger, paying or deleting actions become approvals.
- **In context**, the composer shows one-line suggestions, purple, where the decision is: under a field ("Martin asked in #harbour-pine for this by Thu 11 Dec. Move the due day?"), at the top of This week ("Start with DOC-88…"), as a ghost row in a list. `Tab` accepts, `Esc` dismisses. Dismissals are its feedback.

## 7. Patterns

### List row (the `Row` component)

- 38 px, one line. Left to right: priority glyph lane, key (mono, muted), status glyph, **title** (the only full-strength text), one muted sub-line, then right-aligned lanes: related object, due day, people. Lanes are fixed per view, so the eye scans down a column. An empty property draws nothing.
- Hover tints the row. The keyboard cursor adds a short ink bar on the left. Selected rows show a check and a stronger tint.
- Click a trailing property to open its picker; click the title to open; double-click the title to rename.
- Due days read as words near the present ("Fri", "today", "2d late") and turn amber when due within two days, red when late.

### Group header

- A text band: glyph, name, count, and on the right a total where it means something (money, weighted value). Sticky, collapsible, with `+` to create inside the group.

### Status and priority glyphs

- Status is a circle that fills with progress: backlog dashed, to do empty, doing half, in review three-quarters, done green with a tick, won't do grey with a cross, waiting on client amber with a clock. Priority is three bars filling for low, normal, high; urgent is a red rounded square. No priority draws nothing.

### Filters, display options, views

- `F` opens a typeahead; typing a value ("High", "Sara") makes the filter directly. Filters show as capsule sentences under the header ("Due is this week ×") and live in the URL.
- Display options (`Shift+V`) set layout, grouping, sub-grouping, order and which properties show. "What to show" never removes rows; filters do.
- Changed filters offer "Save view" (`⌥V`). A saved view can be pinned or added to a dashboard's sidebar.

### Detail page

- Header: the thread, "3 of 12 in My work" with ↑ ↓, and `⋯`.
- Reading column about 700 px: title (26 px, 600), body as borderless rich text that saves as you type, then sub-items, dependencies, then Activity. The rail is about 290 px of label and value pairs, grouped (state, people, where, money, linked), ending with "Created by / Changed by".
- Activity is one feed: changes are one muted line (actor, what, when); comments are full blocks; runs of changes by the same actor collapse; an agent's run collapses to one purple line ("Sara's agent worked on this · 3 changes") that expands.

### Peek

- `Space` on a row opens the object in a solid glass sheet on the right, over the list; the list narrows so its lanes stay readable. Enter expands to the page, Esc closes. Inbox and search use a permanent split instead.

### Bulk bar, toasts, undo

- Selecting shows a glass capsule at the bottom: the count and the common actions with their keys.
- Done, won't do, archive, delete and move show a toast with Undo for 10 s (decided).

### Empty states

- One sentence and the next useful thing, never an illustration: "Nothing needs you. Next: Oakline reel due Tue." A list with filters that match nothing says which filter to remove.

### Motion

- 120–180 ms ease-out, only for things that appear (menus, peek, toasts, the dock). Lists don't animate reorders beyond a short settle. Reduced motion turns it off.

## 8. Agents

- **Who they are.** A personal agent shows as "Hammad's agent"; a workspace agent as "Kryft agent · Bookkeeping" (decided naming). The chip is a purple rounded-square bot mark and the name; people are always round avatars.
- **Assign a person, delegate an agent.** A task's assignee is always a person; an agent is its delegate ("Sara's agent · working for Sara"). An agent can't be held accountable, so a person always is. Agents appear in the assignee picker in their own group; picking one sets the delegate and keeps or asks for a person.
- **Attribution everywhere.** Every rail ends with "Created by / Changed by", naming the agent and for whom. Activity lines name the agent. Reports count agent work separately (This week shows "Agents 9" beside people).
- **Approvals.** The agent rules (sending to a client, changing what a client sees, signing, ledger entries, paying, deleting) become Inbox items with the verb Approve. Opening one shows:
  1. what will happen, as paper: the email with its recipients and subject, the ledger lines, the portal change;
  2. why now, in the agent's words, citing the guide it followed ("Chasing payments says to remind at 14 and 30 days");
  3. Approve and send (`A`), Edit (`E`), Decline with a note (`Shift+D`).
     Many approvals from one agent run batch into one item.
- **Agent at work.** On an object an agent is working on, its chip shows a quiet purple pulse and the activity shows its steps (thinking, did, asked you, finished, failed) as they happen. A person can stop it from the chip's menu.
- **The agent's own page** (from the chip): owner, scope (roles it holds, narrowed from its owner's), recent runs, pause.

## 9. Pages

### Inbox (home; S1-03)

- Split: the list (about 420 px) and the open item to its right, which is the object itself with its decision on top.
- List sections: **Needs you** and **Waiting on others** (decided). Rows have two lines: glyph, key and title, age; then the verb you owe and why ("Approve · Hammad's agent wants to send a reminder, 34 days late"). Kinds: approve, sign, review, client ask, mention, assigned, overdue, waiting on client.
- Filter capsules by kind across the top. `E` done, `H` snooze, `U` unread, `J` `K` move, Enter to work in the right pane.
- Client asks (S1-04): a message in a client channel that asks for something becomes an Inbox item "Client ask"; from it, `C` makes it a task with the message linked.

### My work

- Grouped by status (Doing, To do, In review, Backlog), ordered by priority then due day. Tabs: Open, Reviewing, Done. Display options regroup by project or client.

### This week (the default dashboard home; Monday check-in, S1-05, S1-06, S1-09)

- A written briefing, not a widget grid (Hammad chose the reading column). One reading column, about 720 px, and a narrow margin of figures.
- Order: the date; one sentence that says what matters ("Five things need you, and Harbour & Pine is holding up a launch"); up to three composer suggestions; Needs you (top three, link to Inbox); Urgent and high across the team; Waiting on clients, one line per client with Remind; Last week, written as sentences with the numbers in bold (money in and out, deals moved, tasks closed, what slipped) and tasks done per person and by agents; the margin holds money in (sparkline), owed, weighted pipeline, and this week's dates.
- Widgets stay the building blocks of dashboards (decided); the presets lay them out in this column. Each section is a widget with a heading and one dense element.

### Clients and the client page (S1-11, S1-17, S1-18)

- Clients list: name, active projects, waiting on them, owes (mono, red when late), last activity, owner.
- Client page: header with the client's mark, name and inline facts; a strip of five numbers (active projects, waiting on them, owes, billed this year, next milestone); then the client's work as a list grouped by programme, each group header carrying the programme's terms ("$4,000 / month · renews 1 Jan"), each project a row with health, type, waiting count, due, progress and lead. Done projects fold away.
- Rail: contacts with "Invite to portal" right there (S1-17), open documents, invoices, and the latest lines of the client's channel.
- View capsules: Work, Money, Documents, Chat, Activity.

### Project page (S1-10, S1-13, S1-14)

- Header: thread, view capsules (Overview, Tasks, Files, Chat, Money, Settings), New task.
- Overview: type, key and health on one line; the name; the latest written update with health (on track, at risk, off track); the milestones as one line with the next one called out and its progress; **Waiting on the client**, each with what it blocks and how late, and Remind all; then tasks grouped by milestone.
- Rail: status, health, lead, team (people and agents), dates; client, programme, contacts, "client sees the team" switch (decided, off by default); budget, invoiced, margin; channel and contract.
- Projects list (S1-10): searchable, filterable, grouped by client by default.
- Project types change the Overview: a website project adds environments and links; a video project adds the stage line and reviews (below).

### Task

- The detail pattern. Rail: status, priority, due; people (assignee, delegate, reviewer); where (client, programme, project, milestone, what the client sees); linked (channel, mentioned in).
- Body: notes with references, a composer suggestion when one applies, subtasks with progress, **Blocked by** and **Blocks**, Activity, comment box.
- **Waiting on the client** is a task whose assignee is a client contact. It shows the amber clock, says how long, has Remind (`R`), blocks other tasks, and appears in the portal as "waiting on you" (S1-14).

### Pipeline and deal

- Board by stage. Column header: stage name, count, value and probability, and a thin bar for the probability. Each deal is two lines on a tinted rounded block (no shadow): company and value; next step, age, owner. A deal untouched for longer than its stage allows says so in red ("No touch in 16 days").
- `Shift+.` moves to the next stage; drag also works. List view for "my next steps by date". Won this month sits as the last column, quiet.
- Deal page: the detail pattern; touches are the activity; the rail holds stage, value, probability, owner, source, company and contacts.

### Receivables and invoices (S1-15)

- Receivables: the total owed as a big figure, an aging bar with its legend, then invoices grouped by age (90+, 61–90, 31–60, 1–30, not due) with a total per group; rows show client, what it is for, days late, when last reminded, amount. `R` reminds; `X` then `R` reminds several.
- Invoice peek or page: client, due, programme; Send reminder, Record payment, Copy portal link; the invoice as paper; its history (issued, viewed, reminded, paid) with the agent's draft marked in purple.

### Ledger and statements (to prototype next)

- Ledger: a true table with date, entry, account, debit, credit and running balance, all figures in mono and right-aligned, grouped by month with subtotals; a closed month's header carries a lock. A line opens the journal entry in a peek.
- Statements: profit and loss and balance sheet as indented account trees that expand, with period columns and comparison.

### Documents and signing (to prototype next)

- A document page shows the paper in the centre, page thumbnails on the left and the parties on the right: signers in order with their status, and the selected signer's fields. A status timeline sits in the rail. Signing needs a person (agents never sign).

### Video production (to prototype next)

- A video project's Overview adds the stage line (brief → … → delivered). Review page: the player in the centre, versions, comments pinned to timecodes on the right (click to jump), Approve or Request changes as the one primary action, and the deliverables list.

### Portal (to prototype next; S1-20, S1-21, S1-22)

- The client's front page: "Waiting on you" first (approvals, tasks on the client, documents to sign), then each project with its next milestone and progress, then a feed of what happened. Team names only where the project's setting allows.

## 10. Phone

- The same objects, patterns and words. The header holds the dashboard switcher and the floating tab bar shows the dashboard's first four pages plus More (decided). Rows are the same rows, taller for touch. Detail pages put the rail's properties in a sheet under the title. Swipe on an Inbox row: right is done, left is snooze. Approvals open as a sheet with the paper and one Approve button.

## 11. Building and checking it

- Build each pattern once (Row, GroupHeader, PropRow, Status, Priority, Avatar, AgentChip, Kbd, Button, NavItem, Sidebar, InboxRow) and compose pages from them; the canvas's components are the reference for each.
- Every page is checked in a real browser on pretend data at scale (the generator in `packages/api/scripts/fill.ts`): keyboard only, then mouse only; light and dark; with 2,000 rows in a list; with an agent mid-run; with reduced motion and reduced transparency.
- A page passes when: the title is the only full-strength text in its rows; lanes line up down the list; every action shown has a key and appears in ⌘K; Esc always gets out; no spinner appears after first load; nothing has a sharp corner.

## Open points

- The signature elements in section 2 are being drawn on the canvas; this section will name what Hammad keeps.
- Ledger, signing, production and portal screens are next on the canvas.
- How the dock learns that a person knows the keys, and whether it can be turned off.
