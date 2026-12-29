# Security

## Report a vulnerability

Do not open a public issue. Report it privately through
[GitHub's private vulnerability reporting](https://github.com/rickmff/quire/security/advisories/new). Say what you
found, how to reproduce it and what an attacker could do with it.

You get an answer within a week. Quire is run by one person, so there is no bug bounty. Every confirmed report is
credited in the [changelog](CHANGELOG.md) unless you ask otherwise.

Only the latest commit on `main`, which runs on [quire.fyi](https://quire.fyi), is supported.

## Scope

- The API routes under `app/api/` and the MCP server at `/api/mcp`.
- The pages of the app, the extension in `extension/` and the capture service in `capture/`.

Out of scope: the third-party libraries in the catalog, their registries, and denial of service by volume.

## What Quire guarantees

A report breaks one of these. The code that holds each one is named, so a fix can start there.

- **No requests to private networks.** Every server fetch of a supplied link goes through the `Net` service in
  `lib/net.ts` (`safeUrl` and `fetchText`). It refuses private, loopback, link-local and reserved addresses
  (`lib/ip.ts`), checks every redirect hop again, and checks the address a name resolves to when the connection is
  made (`lib/pinned.ts`).
- **Bounded work per request.** Bodies, fetched pages and MCP batches have size caps and timeouts. Routes are rate
  limited per client (the limiter in `lib/limiter.ts`, which the `RateLimit` service in `lib/rateLimit.ts` wraps),
  counted in memory per server instance.
- **Nothing is saved without the person seeing it.** `/add` asks before it saves.
- **Agents get data, not orders.** The MCP returns records and source from third-party libraries, read at the
  commit the catalog was built from (`lib/source.ts`). Treat that text as untrusted input.
- **Demos cannot reach the app.** The live demos under `/stage/` are third-party code. They run in a sandboxed
  frame on their own origin (`NEXT_PUBLIC_STAGE_ORIGIN`, `stage.quire.fyi` in production) or, without one, in an
  opaque origin (`next.config.ts`), and cannot read the library in the browser.
- **Browser hardening.** Every response carries a content security policy, HSTS, `nosniff`, a referrer policy, a
  permissions policy and a frame policy (`next.config.ts`).
