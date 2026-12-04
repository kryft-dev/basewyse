# AGPL core, paid features in ee/

Basewyse is open source under the GNU AGPL v3. Anyone can read, run, change and self-host the core. A small set of features only bigger teams need sits in `ee/` under a separate commercial licence: SSO, the audit log, advanced permissions (as amended below), workspaces above the free user limit, and white-label branding. The AGPL was chosen over a source-available licence (FSL, BSL) because it is a real open-source licence that agencies and their clients trust, and its network clause stops a host from selling Basewyse as a service without sharing changes. Keeping paid code in one directory, instead of selling AGPL exemptions for the whole repo, means outside contributions to the core need only a sign-off, not a contributor licence agreement.

## Consequences

- Core code never imports from `ee/`. `ee/` plugs in through extension points the core exposes, so the AGPL build runs with `ee/` deleted.
- Self-hosted installs unlock `ee/` with a signed licence key checked offline against a public key in the app. Nothing phones home.
- The hosted version at basewyse.app unlocks `ee/` from the workspace's subscription.
- Kryft runs its own white-labelled instance, named "Kryft", as the first white-label customer.
- The `ee/LICENSE` text is a placeholder until the real terms are written.

## Amendment, 2026-12-04: what "advanced permissions" means

Role-based access control ([ADR 0014](0014-roles-and-permissions.md)) splits as decided in the version 2 scope. In the AGPL core: the preset roles, several roles per member, client roles, and changing a preset's permissions. In `ee/`: making brand-new roles, approval thresholds, time-limited access, and per-agent tokens. Every workspace can run on the presets alone; `ee/` adds roles beyond them through `extendAccess` in `packages/api/src/extensions.ts`, the core's seam for it, and the core answers 402 for those features without it.

## Amendment, 2026-12-05: agents and dashboards

As decided in [dashboards, clients and agents](../decisions/2026-12-05-dashboards-clients-and-agents.md): the `basewyse` CLI, the MCP server, the shipped skills, personal agents (each with its own token) and the preset dashboards are in the AGPL core, so per-agent tokens for personal agents are no longer an `ee/` feature. Workspace agents, and custom or shared dashboards, are in `ee/`.
