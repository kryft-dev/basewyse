# Clients reach projects through their company

A client member is never a project member. They see a project because the project's company is their company; there are no rows to keep in sync and nothing to forget when a new project starts for an existing client. What they see is the portal: milestones, the client channel, client-visible files, invoices, and documents. They never see tasks, the internal channel, or the ledger, and that is a boundary rather than a permission, so no role setting can open it. The alternative, adding clients as project members with a restricted role, was rejected because a single missed checkbox would leak internal work.

Amended December 2026 ([ADR 0018](0018-production.md)): clients now see the tasks the agency marks as shown to them on their company's projects, and the approvals that name them. Every other task stays hidden.

Company contacts belong to the team directory and are hidden in the portal, including from client members of that company. Inviting an active contact uses the saved email and company. The recipient gets portal access through the existing invitation acceptance flow and the client roles on their membership.
