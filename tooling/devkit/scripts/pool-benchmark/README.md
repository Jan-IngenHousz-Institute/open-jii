# Local Postgres pool benchmark

Run from the repo root on an isolated local checkout. The runner starts the compiled
backend once per pool size and signs in as the synthetic researcher using the regular
email OTP endpoint. It never uses the checkout's existing environment files or session.
Only the Postgres container participates in the measured request paths.

## Prepare

```sh
export PATH="$HOME/.nvm/versions/node/v26.13.1/bin:$PATH"
node --version
pnpm install --frozen-lockfile
pnpm exec turbo build --filter=backend

ss -H -ltn '( sport = :5462 or sport = :8462 or sport = :3062 )'
docker run -d --name ea-pool-pg --tmpfs /var/lib/postgresql/data:rw,size=768m \
  -p 127.0.0.1:5462:5432 -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=ea_pool \
  postgres:16-alpine -c shared_preload_libraries=pg_stat_statements
docker run -d --name ea-pool-ch --tmpfs /var/lib/clickhouse:rw,size=512m \
  -p 127.0.0.1:8462:8123 -e CLICKHOUSE_DB=ea_pool -e CLICKHOUSE_USER=bench \
  -e CLICKHOUSE_PASSWORD=bench clickhouse/clickhouse-server:25.8.33.6
docker exec ea-pool-pg pg_isready -U postgres -d ea_pool
docker exec ea-pool-pg psql -v ON_ERROR_STOP=1 -U postgres -d ea_pool \
  -c 'CREATE EXTENSION pg_stat_statements'
DATABASE_URL=postgres://postgres:postgres@localhost:5462/ea_pool \
  pnpm --filter database exec drizzle-kit migrate
docker exec -i ea-pool-pg psql -U postgres -d ea_pool \
  < tooling/devkit/scripts/pool-benchmark/seed.sql
docker exec ea-pool-pg psql -v ON_ERROR_STOP=1 -U postgres -d ea_pool \
  -c 'ALTER DATABASE ea_pool SET jit = off'
```

Check that the port check prints no listeners before creating the containers. Confirm
Postgres is accepting connections before running the migration. The seed aborts on a
database with existing users.

## Run

```sh
bench_control_dir=$(mktemp -d /tmp/ea-pool-control-XXXXXX)
export BENCH_SESSION_FILE="$bench_control_dir/session.header"
pnpm --filter @repo/devkit exec tsx scripts/pool-benchmark/run.mjs mix > /tmp/ea-pool-mix.jsonl
export BENCH_OUTPUT=/tmp/ea-pool-diagnostics.jsonl
pnpm --filter @repo/devkit exec tsx scripts/pool-benchmark/run.mjs search > /tmp/ea-pool-search.jsonl
pnpm --filter @repo/devkit exec tsx scripts/pool-benchmark/run.mjs prototypes > /tmp/ea-pool-prototypes.jsonl
```

Run these commands sequentially. The owner-only session header keeps the same
researcher signed in across the three commands. `mix 1` selects pool 1 only. `search A` and
`prototypes D` select one variant each. A new measurement appends diagnostics to
`BENCH_OUTPUT`. Use a new path when keeping independent runs.

The runner copies the backend example to its temporary directory, starts
`node --env-file=.env --import <benchmark-preload> <backend>/dist/main.js`, and
routes any configured external integrations to local endpoints. The preload
enables calibration search so the original use case issues all nine statements.

- Mixed runs use 420 requests per cell. Each of the 14 paths runs 30 times, after
  56 warmups. The four list routes ask for page one with 20 items. The three
  cheap reads share the same fixed cycle as the searches and list routes.
- Search-only runs use 315 requests per cell after 30 warmups. Each of the three
  terms runs 105 times. Each worker starts one request when its previous response
  finishes. HTTP latency includes reading the entire response. Percentiles use
  nearest rank over successful responses.
- A and B run the original search at pools 1 and 10. C captures the original
  parameterized statements on the first request for a term. It uses those exact
  filters, scores, and per-type limits inside a `UNION ALL`. Its compilation
  requests run before the timed cells.
- D copies the source vectors, applies the real read predicates and relationship
  tiers at snapshot creation for this one researcher, and queries the resulting
  flat table with one multicolumn GIN index. It keeps device serial and name
  matching. It omits related-entity text probes, type-specific text matching,
  and their rank bonuses. The snapshot assumes the source rows and permissions
  stay fixed. A later fixture or permission change requires a fresh database.
- The search modes also emit the ordered type and IDs for 30 queries so their
  results can be compared term by term. They record initial per-query driver
  completion at A and B and `EXPLAIN (ANALYZE, BUFFERS)` at D.

Once the runner exits, remove only the containers created above.

```sh
docker rm -f ea-pool-ch ea-pool-pg
rm -f "$BENCH_SESSION_FILE"
rmdir "$bench_control_dir"
```
