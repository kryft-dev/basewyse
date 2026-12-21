# Decisions from the first usability session, 2026-12-05

Hammad did four tasks in version 2 with Kryft's imported data, thinking aloud, with Claude moderating. The method is the usability-testing approach: goal-framed tasks, severity-rated findings, and re-testing after fixes. He completed one task of four without help (finding who owes money, which was easy). The Monday check-in, answering a client about their work and the client portal all failed. Overall the app felt worse than Kryft's scattered repositories: "a thin shell". The full findings are kept outside this repository. This record holds what Hammad decided after reading them.

## What the session found

- **Records don't connect.** There's no client or contact page to start from. A project, task or channel doesn't lead to the client or to the others. "Everything should link to everything else": every record is an object that others can reference, like blocks in Notion, but shaped as an app.
- **Tasks don't open into their context.** Clicking a task row does nothing. Marking it done gives no feedback. The task page lacks the client, programme, people, priority, subtasks and links needed to decide on it.
- **Nothing shows what's waiting on the client**, on either side, and nothing lets the agency nudge them, from a project or from receivables.
- **Clients can't get in properly.** Someone invited who signs in normally is offered "Set up your workspace"; only the invite link works. Inviting a client was hard to find.
- **There's no Monday overview.** The Inbox doesn't cover every kind of item. There's no priority, client asks stay buried in chat, and there's no weekly report of money, sales and work done.
- **What worked:** Finance's receivables aging answered "who owes us and who to chase first" at once.

## Decisions

### Tasks

- **Tasks get a priority.**
- **Statuses gain backlog and won't do.** Won't do closes a task without it being done. [CONTEXT.md](../../CONTEXT.md)'s Status entry changes to match when this is built.

### Projects

- **Projects have types**, such as website, mobile app and video. Each type has its own way of working and its own interface.
- **Every project has a settings page.** One setting is whether the client sees who is working on the project. It's off by default, which keeps today's rule from [ADR 0003](../adr/0003-clients-reach-projects-through-their-company.md) unless a project turns it on.
- **The render pipeline goes.** Video stays as a project type with its tasks, but nothing in Basewyse links to rendering or talks to outside render machines. Render runs, the render runner and their costs are removed. [ADR 0018](../adr/0018-production.md) is to be amended when this is done.

### The interface

- **Highly customisable and composable.** This extends the custom dashboards in [dashboards, clients and agents](2026-12-05-dashboards-clients-and-agents.md) to the rest of the app.

### The composer

The composer is the app's AI. It has the agency's full context and cuts the clicks and typing needed for an action to the minimum: it works out what the person wants, so they don't have to click around and fill in forms. It isn't only a text box. It shows up in context, and it grows as the agency uses it and gives feedback. Examples so far, not a complete list:

- **On sign-in:** it suggests tasks for the person, based on who they are, the time of day and the work in progress.
- **On a contact** with a website or social page: it offers to fill in the details by reading it.
- **When building a dashboard view:** the person says what they want and the composer builds it.
- **On a task:** when a client asked in chat for something on it, it suggests the subtask, due date, priority or assignee.
- **On a project's new task:** paste or upload meeting notes or a transcript, and it suggests the tasks in them.
- **On the phone:** a sales rep shares a screenshot of someone's profile from any platform, and the composer recognises a contact being added by a rep and puts it in.

Actions the composer suggests follow the agent rules in the dashboards, clients and agents record: anything sent to a client, signed, posted to the ledger, paid or deleted needs a person's yes.

### Feedback from users

- **The app gathers feedback from the people using it**, so Basewyse can improve, and so the composer can grow. The feedback is interactive, not a free-text box.

### Test data

- **Pretend data in bulk.** A generator fills a database with thousands of made-up records across every module, so the interface can be tested at scale and shown without exposing Kryft's real data.

## Open points

- How the composer is built, and what it may do without asking, beyond the agent approval rules.
- What "interactive feedback" looks like.
- Which interface each project type gets, and how types relate to dashboards and the client → programme → project grouping.
