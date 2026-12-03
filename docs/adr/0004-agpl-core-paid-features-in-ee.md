# AGPL core, paid features in ee/

Basewyse is open source under the GNU AGPL v3. Anyone can read, run, change and self-host the core. A small set of features only bigger teams need sits in `ee/` under a separate commercial licence: SSO, the audit log, advanced permissions, workspaces above the free user limit, and white-label branding. The AGPL was chosen over a source-available licence (FSL, BSL) because it is a real open-source licence that agencies and their clients trust, and its network clause stops a host from selling Basewyse as a service without sharing changes. Keeping paid code in one directory, instead of selling AGPL exemptions for the whole repo, means outside contributions to the core need only a sign-off, not a contributor licence agreement.

## Consequences

- Core code never imports from `ee/`. `ee/` plugs in through extension points the core exposes, so the AGPL build runs with `ee/` deleted.
- Self-hosted installs unlock `ee/` with a signed licence key checked offline against a public key in the app. Nothing phones home.
- The hosted version at basewyse.app unlocks `ee/` from the workspace's subscription.
- Kryft runs its own white-labelled instance, named "Kryft", as the first white-label customer.
- The `ee/LICENSE` text is a placeholder until the real terms are written.
