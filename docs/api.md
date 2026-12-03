# The API, sign-in and the realtime socket

Every Basewyse client, the web app, the phone app and anyone's script, uses the same three things on an instance. `<instance>` below is the address it runs at, such as `http://localhost:3000`.

| What           | Where                                                                               | Built with                                                         |
| -------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Sign-in        | `<instance>/api/auth/*`                                                             | Better Auth ([ADR 0010](adr/0010-better-auth-with-workspaces.md))  |
| The API        | `<instance>/api/rpc/*`                                                              | oRPC ([ADR 0007](adr/0007-orpc-is-the-one-api.md))                 |
| The same, REST | `<instance>/api/v1/*`, document at `/api/v1/spec.json`, reference at `/api/v1/docs` | oRPC OpenAPI                                                       |
| Realtime       | `ws(s)://<instance>/api/socket`                                                     | Nitro WebSockets ([ADR 0008](adr/0008-websockets-for-realtime.md)) |
| Health         | `<instance>/api/health`                                                             |                                                                    |

The procedures live in `packages/api/src/router.ts`. A typed client for TypeScript is `createApiClient` from `@basewyse/api/client`.

## Signing in

People sign in with a link sent by email. There are no passwords.

1. `POST /api/auth/sign-in/magic-link` with `{ "email": "…", "callbackURL": "…" }`. The web app sends `"/"`; the phone app sends a `basewyse://` address.
2. The email links to `<instance>/sign-in/link?token=…&callbackURL=…`. That page, not the link, spends the one-time token, so mail scanners that open links cannot use it up.
3. On the web, the page calls `GET /api/auth/magic-link/verify?token=…`, which sets the session cookie.
4. If the callback starts with `basewyse://`, the page instead opens that address with `token=…` added, unspent, and the phone app verifies it itself (below).

Asking for links is rate-limited per caller address, and one email address gets at most five links in 15 minutes; past either limit the answer is `429`.

A session lasts thirty days and slides forward as it is used. Sessions are stored in Valkey.

Send the session with every request in one of two ways:

- **Cookie:** the `better-auth.session_token` cookie (`__Secure-` prefixed over HTTPS). Browsers do this on their own.
- **Bearer:** `Authorization: Bearer <session token>`. Any response that sets the session also returns the token in a `set-auth-token` header.

## Workspaces

A user can be in several workspaces. The session has one active workspace, and workspace procedures act in it. `workspace.create` makes a workspace with the caller as owner and makes it active; `workspace.setActive` switches. Every query inside a workspace runs under Postgres row-level security for that workspace, so one workspace can never read another's rows.

## Procedures

| Procedure              | REST                                                         | What it does                                                                                                                                                  |
| ---------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `me`                   | `GET /api/v1/me`                                             | The signed-in user and their active workspace id                                                                                                              |
| `setName`              | `POST /api/v1/me/name`                                       | Sets the user's name                                                                                                                                          |
| `workspace.create`     | `POST /api/v1/workspaces`                                    | Creates a workspace, caller as owner, and makes it active                                                                                                     |
| `workspace.list`       | `GET /api/v1/workspaces`                                     | The caller's workspaces                                                                                                                                       |
| `workspace.setActive`  | `POST /api/v1/workspaces/active`                             | Switches the active workspace                                                                                                                                 |
| `inbox.list`           | `GET /api/v1/inbox`                                          | Needs you (`items`: open tasks on the caller; `deals`: their open deals past the expected close date) and `waitingOnOthers` (open tasks they made for others) |
| `myWork.list`          | `GET /api/v1/my-work`                                        | My work: the caller's open tasks, grouped by project, tasks on no project last                                                                                |
| `member.list`          | `GET /api/v1/members`                                        | The members who do the work (no clients), to put on projects and tasks                                                                                        |
| `company.list`         | `GET /api/v1/companies`                                      | Every company, with its number of projects                                                                                                                    |
| `company.create`       | `POST /api/v1/companies`                                     | Adds a company (owners and admins)                                                                                                                            |
| `project.list`         | `GET /api/v1/projects`                                       | The projects the caller can see, with company, status and open task count                                                                                     |
| `project.get`          | `GET /api/v1/projects/{id}`                                  | One project, its members with their project roles, and its tasks                                                                                              |
| `project.create`       | `POST /api/v1/projects`                                      | Starts a project, for `companyId` or internal (owners and admins; the creator becomes manager)                                                                |
| `project.update`       | `POST /api/v1/projects/{id}`                                 | Renames it or sets `status`: `active`, `on_hold`, `done` (its managers)                                                                                       |
| `project.addMember`    | `POST /api/v1/projects/{projectId}/members`                  | Puts a member on, or changes their project role: `manager`, `contributor`, `viewer`                                                                           |
| `project.removeMember` | `DELETE /api/v1/projects/{projectId}/members/{membershipId}` | Takes a member off                                                                                                                                            |
| `task.create`          | `POST /api/v1/tasks`                                         | Creates a task, optionally on `projectId`; on the caller unless `assigneeIds` says otherwise (`[]`: open to anyone)                                           |
| `task.setAssignees`    | `POST /api/v1/tasks/{id}/assignees`                          | Replaces who the task is on                                                                                                                                   |
| `task.claim`           | `POST /api/v1/tasks/{id}/claim`                              | Takes an open-to-anyone task onto the caller (`CONFLICT` if someone has it)                                                                                   |
| `task.complete`        | `POST /api/v1/tasks/{id}/complete`                           | Marks a task done                                                                                                                                             |
| `deal.list`            | `GET /api/v1/deals`                                          | The Pipeline: the deals the caller can see, by stage                                                                                                          |
| `deal.get`             | `GET /api/v1/deals/{id}`                                     | One deal, what the caller may do to it, and its company's projects                                                                                            |
| `deal.create`          | `POST /api/v1/deals`                                         | Adds a deal for `companyId`, or a new company by `companyName` (owners and admins), with `valueMinor` and `currency`                                          |
| `deal.update`          | `POST /api/v1/deals/{id}`                                    | Changes its title, value, currency, `ownerId` (owners and admins), `expectedCloseOn` or `description`                                                         |
| `deal.move`            | `POST /api/v1/deals/{id}/stage`                              | Moves it to `lead`, `contacted` or `proposal`; a lost deal moved back is open again                                                                           |
| `deal.win`             | `POST /api/v1/deals/{id}/win`                                | Wins it, with an optional `reason`; `project` starts (`create`) or links (`link`) its project in the same step                                                |
| `deal.lose`            | `POST /api/v1/deals/{id}/lose`                               | Loses it, with a `reason`                                                                                                                                     |

Everything from `inbox.list` down is for owners, admins and staff. Client members get `FORBIDDEN`: the portal never shows tasks or the pipeline, and clients reach projects through their company in the portal, which is not built yet ([ADR 0003](adr/0003-clients-reach-projects-through-their-company.md)).

Who sees what among the rest:

- Owners and admins see and run every company, project, task and deal. Only they add companies and start projects.
- Staff see the projects they are on. Their project role decides the rest: managers rename the project, change its status and say who is on it; contributors add, assign, claim and complete its tasks; viewers only look. A project the caller cannot see answers `NOT_FOUND`.
- A task with no project is seen by whoever made it, its assignees, owners and admins.
- A task goes only on members who are not clients, and a project's task only on people who can see the project. Its assignees can always complete it.
- Staff see and work the deals they own: they add them for an existing company, move, win and lose them, but do not give them to someone else. A deal they do not own answers `NOT_FOUND`.
- A deal's owner is a member who is not a client. Values are integer minor units (cents) with a three-letter `currency`; `expectedCloseOn` is a day, `YYYY-MM-DD`.
- Deals move through `lead`, `contacted` and `proposal` with `deal.move`, and reach `won` or `lost` only through `deal.win` and `deal.lose`. Losing needs a reason.
- Winning a deal offers to create the project (CONTEXT.md). `project: { mode: "create", name?, memberIds? }` starts a project for the deal's company, named after the deal unless `name` says otherwise, with the winner and the deal's owner as managers and `memberIds` as contributors. `project: { mode: "link", projectId }` links one of the same company's projects and puts the deal's owner on it. Either way it is one transaction: if the project cannot be made, the deal is not won. Only owners and admins start or link a project; staff win without one, and an owner or admin calls `deal.win` again with `project` later. A won deal with a project stays won (`CONFLICT` on moving or losing it).

Errors use oRPC's codes: `UNAUTHORIZED` (no session), `PRECONDITION_FAILED` (no active workspace), `FORBIDDEN`, `NOT_FOUND`, `BAD_REQUEST`.

## Realtime

Open `ws(s)://<instance>/api/socket` with the session, as a cookie or as `Authorization: Bearer <token>`. The connection is refused with 401 without a session, and 409 if the session has no active workspace. After switching workspace, reconnect.

The server sends JSON text messages:

- `{ "type": "ready", "workspaceId": "…" }` once connected.
- `{ "type": "task.changed", "workspaceId": "…", "taskId": "…" }` whenever a task in the workspace is created, assigned, claimed or completed, by anyone, on any app instance.
- `{ "type": "project.changed", "workspaceId": "…", "projectId": "…" }` when a project is started or changed, or someone is put on or taken off it.
- `{ "type": "company.changed", "workspaceId": "…", "companyId": "…" }` when a company is added.
- `{ "type": "deal.changed", "workspaceId": "…", "dealId": "…" }` when a deal is added, changed, moved, won or lost. Winning one into a project also sends `project.changed`.

Events carry ids only, and go to every member's socket in the workspace, so refetch through the API, where the rules above apply. On any of them, refetch what is on screen (`inbox.list`, `myWork.list`, `project.list`, `project.get`, `deal.list`, `deal.get`); also refetch after reconnecting, in case something changed while the socket was down. Send the text `ping` to get `pong`.

## The phone app

The phone app (`apps/mobile`) talks to any instance, so it asks for the instance address first and keeps it.

- **Sign-in:** use Better Auth's Expo client (`@better-auth/expo/client`, `expoClient({ scheme: "basewyse", storage: SecureStore })`) with `magicLinkClient()` and `organizationClient()`, and `baseURL: "<instance>"`. Ask for the link with `callbackURL: "basewyse://sign-in"`. When the app opens `basewyse://sign-in?token=…`, call `authClient.magicLink.verify({ query: { token } })`: the Expo client stores the session cookie in SecureStore. The server already trusts the `basewyse://` scheme.
- **API:** `createApiClient({ url: "<instance>/api/rpc", headers: () => ({ cookie: authClient.getCookie() }) })` from `@basewyse/api/client`, or plain HTTP against `/api/v1`.
- **Realtime:** `new WebSocket("wss://<instance>/api/socket", undefined, { headers: { cookie: authClient.getCookie() } })`. React Native's WebSocket accepts headers as its third argument.
