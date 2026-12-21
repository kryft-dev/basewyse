# Clients reach projects through their company

A client member reaches projects through their company and their programme scope. A project can sit directly under a company or under one of its programmes. A client member with whole-company access reaches both. A client member with selected programmes reaches those programmes and their projects. An empty selection grants access to no programme work. Portal roles still determine which parts of the visible work a member can use, such as client channels, client-visible files, invoices, documents, and approvals. Internal channels and agency records stay on the team side.

Amended December 2026 ([ADR 0018](0018-production.md)): clients now see the tasks the agency marks as shown to them on their company's projects, and the approvals that name them. Every other task stays hidden.

Company contacts belong to the team directory and are hidden in the portal, including from client members of that company. Inviting an active contact uses the saved email and company. The recipient gets portal access through the existing invitation acceptance flow and the client roles on their membership.

An invitation can set a programme selection for the client membership. The agency can update that selection while the contact remains a member. Existing memberships and pending invitations retain whole-company access on upgrade. Contracts, invoices, and client channels can also belong to a programme directly. Project-linked records inherit their project's scope, so project changes apply to those records and their files together. API queries, database policies, email, and realtime delivery apply the same company and programme boundary.
