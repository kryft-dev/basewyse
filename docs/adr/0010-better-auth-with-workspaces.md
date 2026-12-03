# Better Auth with workspaces

Sign-in, sessions and workspaces run on Better Auth. Its organization plugin maps onto the glossary: an organization is a Workspace, a member is a Membership, and roles are owner, admin, staff and client. Sessions live in Valkey through Better Auth's secondary storage. People sign in with an emailed code or link, a passkey, or Google. SSO through `@better-auth/sso` (OIDC and SAML) is a paid feature and lives in `ee/`.
