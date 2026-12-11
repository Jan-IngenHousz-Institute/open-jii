# @repo/auth

Shared [Better Auth](https://better-auth.com) configuration for openJII — sessions with email OTP sign-in, organizations (a personal organization is provisioned for every user), API keys, passkeys, last-login-method tracking, and optional generic OAuth providers (ORCID), with the Expo plugin for mobile. Uses `@repo/database` for storage and `@repo/transactional` for auth emails.

Consumed by the backend (server) and by the web and mobile apps (clients).

## Tests

`pnpm --filter @repo/auth exec vitest run` starts its own throwaway Postgres in Docker on a free loopback port, applies the migrations from `packages/database`, and removes the container when the run ends. Docker has to be running. The run does not use the local database or the backend's test database.
