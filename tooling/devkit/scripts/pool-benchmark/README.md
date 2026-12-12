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

## Choose the search fixture

The commands above reproduce the original pool benchmark with empty workbook cells.
For populated workbooks, **replace the seed command** on a fresh, migrated container
with the following commands. Keep the same JIT setting on both builds.

```sh
bench=tooling/devkit/scripts/pool-benchmark
docker cp "$bench/seed.sql" ea-pool-pg:/tmp/seed.sql
docker cp "$bench/seed-populated.sql" ea-pool-pg:/tmp/seed-populated.sql
docker exec ea-pool-pg psql -X -U postgres -d ea_pool -f /tmp/seed-populated.sql
```

On `ea_pool` the script loads `seed.sql` itself. The second stage reproduces the
populated search fixture used at `ce72161e7`. It checks the input counts before
writing and verifies workbook sizes, searchable text, repeated references,
experiment links and grant overlap before committing. Use a fresh database for
each fixture and label results separately.

- The 2,000 workbooks have 23,996 cells. There are 667 arrays of 8 cells, 667 of 12
  and 666 of 16. Each stage has a field note, protocol, macro and reading. Repeating
  the first references gives 5,999 references to 2,000 children of each type, with
  3,999 distinct workbook and child pairs per type.
- Of the 1,000 linked experiments, 942 are active and 58 archived. The original
  800 public and 1,200 private workbooks retain their creator grants and direct shares.
- The fixture has 24,452 grants. Reader `user:1` is the HTTP runner's researcher.
  Reader `user:360` belongs to 12 teams and 40 organizations and reaches 4,334
  distinct resources through teams and 3,947 through organization grants, with
  1,832 in both sets. SQL probes use `md5('user:360')::uuid` for that reader.

| Probe                                        | Expected behavior in the populated fixture                                     |
| -------------------------------------------- | ------------------------------------------------------------------------------ |
| `chlorophyll`                                | Common name and description hits across types.                                 |
| `ambient light`                              | Markdown in every workbook contributes to its text vector.                     |
| `synthetic researcher` or `Avery Researcher` | Match active author profiles. Avery wrote six workbooks.                       |
| `verdantprobe`                               | Only child names match. Reader 1 sees five workbooks and reader 360 sees nine. |
| `fundamentally absent`                       | Neither reader gets a hit.                                                     |

For `verdantprobe`, workbook 50 matches through private protocol 87 for reader 360
only. Archived experiment 85 cannot surface workbook 170 for either reader. Filtering
to `md5('org:44')::uuid` gives both readers just workbook 40.

## Run

```sh
bench_control_dir=$(mktemp -d /tmp/ea-pool-control-XXXXXX)
export BENCH_SESSION_FILE="$bench_control_dir/session.header"
results=$(mktemp -d /tmp/ea-pool-results-XXXXXX)
pnpm --filter @repo/devkit exec tsx scripts/pool-benchmark/run.mjs mix > "$results/mix.jsonl"
export BENCH_OUTPUT="$results/diagnostics.jsonl"
pnpm --filter @repo/devkit exec tsx scripts/pool-benchmark/run.mjs search > "$results/search.jsonl"
pnpm --filter @repo/devkit exec tsx scripts/pool-benchmark/run.mjs prototypes > "$results/prototypes.jsonl"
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

## Replay the populated search comparison

The preserved two-build runner has its own preloads and shorter timing loop. Keep
its source, original database and outputs intact. Once a disposable clone of the
original seed is available, set `bench_container` to its local container and
`bench_clone` to its database name, `ea_search1_cells_` plus eight lowercase letters
or digits. This path skips loading the base seed. Run it once on that clone.

```sh
docker exec -i "$bench_container" psql -X -U postgres -d "$bench_clone" \
  < tooling/devkit/scripts/pool-benchmark/seed-populated.sql
```

In the comparison checkout, set `preserved_runner` to the directory containing the
two-build scripts. Keep the runner's compiled baseline and candidate, calibration
flag and pool-size override. A sibling directory preserves relative imports.

```sh
bench_copy=$(mktemp -d "$PWD/tooling/devkit/scripts/populated-XXXXXX")
cp "$preserved_runner"/*.mjs "$bench_copy/"
```

In the copy, point `run.mjs` and both database guards in `baseline-preload.mjs`
and `backend-preload.mjs` at the clone. Set `searchTerms` to
`["verdantprobe", "fundamentally absent", "chlorophyll"]`. Only these terms are
timed. In `sampleTerms`, replace the duplicate standalone `"fundamentally absent"`
with `"ambient light"` and keep `"synthetic researcher"` for the author check.
HTTP uses reader 1. For reader 360, also retarget the copied SQL parity helper's
database and term list. Check that the copied preloads still match the use case
signature before comparing a later build.

```sh
results=$(mktemp -d /tmp/ea-pool-populated-XXXXXX)
bench_control_dir=$(mktemp -d /tmp/ea-pool-control-XXXXXX)
(
  set -e
  export BENCH_SESSION_FILE="$bench_control_dir/session.header" BENCH_JIT_OFF=1
  unset BENCH_BASELINE
  BENCH_BASELINE=1 BENCH_OUTPUT="$results/before-trace.jsonl" \
    pnpm --filter @repo/devkit exec tsx "$bench_copy/run.mjs" search > "$results/before.jsonl"
  BENCH_OUTPUT="$results/after-trace.jsonl" \
    pnpm --filter @repo/devkit exec tsx "$bench_copy/run.mjs" search > "$results/after.jsonl"
)
```

Check the traces for the JIT setting and statement count. Each pool and
concurrency pair gets 3 warm-ups and 15 timed requests. Keep these results
separate from the 315-request runs above.
