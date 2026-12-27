# Security policy

## Reporting a vulnerability

Please do **not** open a public issue for security problems. Report them privately through
GitHub's "Report a vulnerability" button (Security tab, private vulnerability reporting).

Include what you found, how to reproduce it, and what an attacker could do with it. You will get an
answer within a week. Please give us reasonable time to fix the issue before you disclose it.

## Supported versions

Only the latest commit on `main` is supported. There are no maintained release branches yet.

## Scope

In scope: the server (`apps/server`), the client (`apps/client`), the Teams app package
(`apps/teams-app`), the desktop wrapper (`apps/desktop`) and the deployment files in `deploy/`.
Out of scope: your own deployment's configuration (for example a missing `SESSION_SECRET` or a wrong
`TRUST_PROXY`), and the third-party services Hallway talks to (Microsoft, Aya, MET Norway).

The security model is described in
[docs/architecture/10-privacy-security.md](docs/architecture/10-privacy-security.md).
