---
name: openjii-local-stack
description: Prepare or authenticate to an openJII local checkout.
---

# OpenJII local stack

Read `AGENTS.md` first.

1. Run `pnpm db:setup` to start Postgres, reset the local database, and apply migrations.
2. Run `pnpm --filter database db:seed` to seed local users and data.
3. Run `pnpm dev:fb` to start the backend and web applications.
4. Run `pnpm local:login` when the local API needs a signed-in call. It writes
   `.claude/session.header`; use it with `curl -H @.claude/session.header ...` and never read the
   file itself.

Uploaded images need a stand-in for the image bucket: `pnpm --filter backend images:up` starts it on
port 9005 and `images:down` stops it. Skip it unless the work stores an image; the backend starts
without it. The image settings are in `apps/backend/.env.example`.

Do not run database setup unless the user has authorized resetting local data.
