# ee/

Paid Basewyse features, under the licence in [LICENSE](LICENSE), not the AGPL.

What lives here: SSO, the audit log, advanced permissions, workspaces above the free user limit, and white-label branding. Everything else belongs in the AGPL core. Core code never imports from `ee/`; `ee/` plugs into the core through the extension points the core exposes.
