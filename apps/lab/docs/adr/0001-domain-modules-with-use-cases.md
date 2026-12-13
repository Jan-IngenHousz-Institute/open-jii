# Domain modules with one folder per use case, inside TanStack Start

Server code is organised by bounded context under `src/modules/<context>/`, each split into `core` (models, pure rules, ports for external systems), `application` (one folder per use case, plus in-context services), `infrastructure` (Drizzle repositories and external adapters) and `presentation` (server functions and query options). This mirrors the openJII backend's layering so people move between the two codebases without relearning where things live, while keeping TanStack Start: routes and server functions are the presentation layer, made thin, and there is no NestJS, DI container or controller layer. `src/common` holds the shared transaction kernel; `src/db` keeps the schema where Drizzle and the migrations expect it.

## Considered Options

- **Stay flat** (`src/server`, `src/domain`, `src/lib`, `test/`): cheapest, but 82 server files with prefixes standing in for contexts, and no visible boundary between a rule, a workflow and a query.
- **Migrate to NestJS like openJII**: identical structure, but replaces the SSR server, auth wiring and deployment for no product gain.
- **Full hexagonal with repository interfaces and in-memory fakes**: rejected. Nearly every write depends on the advisory domain lock, overlap exclusion, append-only triggers and compound scope keys, which a fake would not reproduce. Repositories are concrete Drizzle code and use-case tests run against the disposable Postgres database, as openJII does. Interfaces exist only for external systems (Databricks, openJII session API, notification channels, object storage).

## Consequences

- Use cases are plain async functions taking dependencies, the actor and input. They keep throwing typed errors; there is no Result type.
- Tests sit next to the code they cover and run against real Postgres; checks of the built server sit beside `server/` as `*.built.test.ts`, and the shared harness and fixtures live in `src/testing/`.
- Tables, columns, env vars and URLs keep their historical names (`assets`, `allocations`, `errors`); module and use-case names follow the glossaries.
