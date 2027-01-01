# Web E2E

The Playwright suite drives the real web and backend applications. It types through the email-OTP
login flow, reads the OTP from the local Postgres database, and exercises browser behavior that
unit tests cannot cover reliably: hydration, navigation, keyboard shortcuts, and runtime errors.

## Run locally

Prepare and start the local stack:

```sh
pnpm db:setup
pnpm --filter database db:seed
pnpm dev:fb
```

In another terminal, once both applications are ready, run the suite:

```sh
pnpm --filter @repo/e2e exec playwright install chromium
pnpm e2e
```

The default web URL is `http://localhost:3000`, the seed identity is `seed@openjii.local`, the
database is `postgresql://postgres:postgres@127.0.0.1:5432/openjii_local`, and the auth secret that
decrypts stored sign-in codes is the one in `apps/backend/.env.example`. Override them with
`E2E_BASE_URL`, `E2E_EMAIL`, `E2E_DATABASE_URL`, and `E2E_AUTH_SECRET` when needed. Authentication
state is recreated under `.auth` for every run. Fixture cleanup only accepts the `openjii_local`
database on a loopback host unless `E2E_ALLOW_UNSAFE_DATABASE=1` is set.

The Web E2E workflow runs nightly at 02:17 UTC and on manual dispatch. It uses a production build
and its standalone server while local development uses `next dev`. Playwright starts the servers
and waits for the backend health check and rendered login page before authentication starts.

The workflow runs two suites, each on its own machine with its own database and servers. `app`
runs every test without the `@store` tag, with no data store. `store` runs the tests tagged
`@store`, with ClickHouse and the store flag on. Tag a test `@store` when it reads from the data
store. Keep the databases separate: the sign-in rate limit counts requests in PostgreSQL, and it
only starts over after a minute without requests.

## Tests and artifacts

- `specs/chrome-refresh.spec.ts` covers the authenticated application shell and experiment chrome.
- `specs/workbook-search.spec.ts` covers server-side workbook search and attachment.
- `specs/registration.spec.ts` covers a new account registering and landing on home.
- `scripts/record-maintenance.ts` records maintenance-mode screenshots and video but is not a test.
- `scripts/capture-docs-media.ts` stages documentation screenshots and recordings for `apps/docs`.
- `scripts/capture-ticket-screens.ts` captures the screens a Linear ticket carries.
- `pnpm --filter @repo/e2e test` runs the unit tests for the capture tooling and the simulated bench, not the browser suite.

## Simulated bench

`serial-bench/` holds simulated serial ports, the model of a calibration bench, and one simulated
instrument per file: MiniPAR, Ambit, Ambyte, MultispeQ and its tool board. Each is written from the
instrument's firmware, and lint keeps the platform's own drivers out of the folder. A browser spec
that imports `test` from `serial-bench/bench-fixture.ts` gets the ports in its page.

`pnpm --filter @repo/e2e test` runs their unit tests. `pnpm --filter @repo/e2e flag-server` answers
both applications' flag requests on `http://127.0.0.1:3399` with `iot-devices` switched on.

`specs/group-bench.spec.ts` runs on these ports. It registers a MiniPAR and a MultispeQ through the
API under new serials, puts them in a new group, and connects three units on the group's Bench tab:
the MiniPAR, which matches by its MAC; the MultispeQ, whose four bytes the operator confirms; and a
second MiniPAR nobody registered, which is registered to the group on the spot. Each run leaves its
group and devices in the database.

It skips unless `E2E_CALIBRATION=1` is set, and needs the `iot-devices` flag on in the web server and
the backend. Start the flag server, then set `POSTHOG_KEY` and `POSTHOG_HOST` in `apps/backend/.env`
and `NEXT_PUBLIC_POSTHOG_KEY` and `NEXT_PUBLIC_POSTHOG_HOST` in `apps/web/.env` to
`http://127.0.0.1:3399` and any placeholder key other than `phc_0000`. The nightly Web E2E workflow
does the same.

## Documentation media

The docs site's web screenshots come from here because this package already owns a browser and a
seeded session. Shots are declared in `docs-media/shots.ts` and the published frames in
`docs-media/frames.ts`; both are explained in `apps/docs/media/web/README.md`.

```sh
pnpm --filter @repo/e2e capture-docs-media --list
pnpm --filter @repo/e2e capture-docs-media --only dashboard,experiments-list
pnpm --filter @repo/e2e capture-docs-media --theme dark
```

Captures are staged in `apps/docs/.capture/web` and are never published automatically. `ffmpeg` is
required for the scale, metadata strip and encode.

## Ticket screens

A Linear ticket that changes a screen carries a picture of the change, taken from the real app with
the change scaffolded into it. A local stack has no warehouse, so `ticket-screens/` holds fixtures
that answer the requests it cannot, installed in the browser before the page loads:

- `FixtureWarehouse` answers an experiment's four data routes from fixture tables, with the
  filter, bucket, aggregate and paging rules of the backend's query builder.
- `NonMemberView` shows an experiment as a signed-in non-member sees it.
- `FixtureRoute` answers one path with a fixed body, and `FixtureTransform` rewrites a real one.
- `HideTestPrefixes` drops `[Seed]` and `[Local]` from every name, and runs on every shot.
- `ChangeMarker` outlines the changed part with a short tag and returns the crop around it.

Shots live in `ticket-screens/shots.ts`. The one shot on `main` is an example; a project adds its
own on its scaffold branch, which is never merged. Sign in once, then capture:

```sh
pnpm --filter @repo/e2e exec playwright test --project setup
pnpm --filter @repo/e2e capture-ticket-screens --list
pnpm --filter @repo/e2e capture-ticket-screens --only example-data-table
```

Captures land in `apps/e2e/.ticket-screens` as 2x PNGs, with a `.failed.png` beside any shot that
stopped, showing where. The fixture tables in `ticket-screens/fixture-tables.ts` are generic example
data; a project that needs other shapes adds its own tables beside them.

HTML reports are written below `playwright-report`. Failed runs retain screenshots and videos below
`test-results`, and CI retries capture traces there; both directories are ignored by Git.

## Timed list chart QA

OJD-2758 has a browser suite against the real API and ClickHouse, plus four
capture shots. Use a disposable local stack with migrations and `db:seed`
applied. Enable `store-experiment-reads` for the seed identity on the backend.
The store reader needs the standard grants and experiment row policies.

The `store` suite of Web E2E starts the test ClickHouse service with `db:test:data-store:start` and applies
the migrations, grants and policies with `db:test:store`. It seeds both synthetic datasets
and runs a local flag server that enables store reads only for the seed user.
The private suite stays opt-in.

Set `E2E_DATABASE_URL` to that stack's `openjii_local` database and
`E2E_STORE_URL` to its ClickHouse HTTP URL. The fixture refuses non-loopback
stores and uses `E2E_STORE_USER` / `E2E_STORE_PASSWORD`, defaulting to
`openjii_admin` / `local`. `E2E_BASE_URL` and `E2E_API_URL` select the web and API.
These settings must point to the same stack. The fixture only replaces its three
named QA datasets in the seed user's first active seeded experiment.

```sh
pnpm --filter @repo/e2e exec tsx scripts/seed-timed-list-qa.ts
pnpm --filter @repo/e2e exec playwright test --project setup
pnpm --filter @repo/e2e exec playwright test specs/timed-list-charts.spec.ts --project chromium --no-deps
pnpm --filter @repo/e2e capture-docs-media --only timed-list-line,timed-list-scatter,timed-list-dashboard,timed-list-truncation
```

The fixture gives cohorts A and B three parent rows each. Each row has a scalar
baseline, three `burst` points at `row_time - 1`, `row_time`, and `row_time + 1`,
and two `other` points at `row_time + 0.5` and `row_time + 1.5`. The reference
dataset matches by device name and timestamp. With cohort A selected, the four
series contain 9, 3, 3, and 6 points; reference values are all 34. Cohort B's
reference is 38. The cap dataset has one row with 100,001 readings.

The suite verifies picking and saving lists, both chart types, matched scalar
values, chart and dashboard filters, legacy saves and the expanded cap notice.
It skips locally when `E2E_STORE_URL` is unset. Captures stay staged for human review.

### Reading times across time zones

`specs/ambit-reading-times.spec.ts` checks that a reading and its row share one
instant on a date axis. It draws lists whose `t` is Unix milliseconds in
Chromium contexts set to UTC, Europe/Amsterdam and Australia/Darwin. It then
compares the positions Plotly computed for Line and Scatter, for the WebGL
path, and for a vertical reference line. Seed its dataset on the same stack
first. The spec skips when `E2E_STORE_URL` is unset.

```sh
pnpm --filter @repo/e2e exec tsx scripts/seed-ambit-over-time-qa.ts
pnpm --filter @repo/e2e exec playwright test specs/ambit-reading-times.spec.ts --project chromium --no-deps
pnpm --filter @repo/e2e capture-docs-media --only readings-newest-window
```

The fixture replaces only its three named datasets. It holds three synthetic
sensors over three days: a 45-reading trace every minute and a 180-reading
flash every ten minutes in daylight, 699,840 readings per list. A second
dataset counts times from the start of each measurement, and a third holds a
heartbeat every five minutes for the second-table match. The suite checks that
the newest 100,000 rows include the end of day three for both series when
`trace` is paired with `phi2` or `ref_trace`. With no timestamp on X, the chart
keeps all 4,536 yields, labels the window as reading times only and explains
how to align the series.

### Authorized private traces

For an explicitly authorized production-data check, keep the export outside Git.
`E2E_PRIVATE_TIMED_READINGS` accepts a JSON array of 200 measurements, each a nonempty
array of finite numeric `{t, v}` pairs with no other fields. The sample can contain
at most 99,800 readings in total. The 200 baseline rows take the remaining places
in the chart's 100,000-row limit. Use a mode-0600 file in a mode-0700
folder under `/tmp`. The helper removes the common time origin and loads only the
`private_timed_qa` dataset of the disposable seeded experiment. It generates local
row metadata; production identifiers are never needed.

Use the same loopback stack settings as above. The private suite verifies the
expanded API count, exact plotted time/value pairs, scalar context,
zoom and reload for line and scatter. When the chart reduces a line, the test
selects **Show every point** before comparing readings. A parent filter
also checks one complete longest burst in time order. Each baseline uses the first
reading in the original measurement, even when the times are out of order. The suite prints only
counts and boolean results, and disables browser recordings and failure captures.
It skips unless both private input and local store settings are provided.

```sh
pnpm --filter @repo/e2e exec playwright test specs/private-timed-list-charts.spec.ts --project chromium --no-deps --reporter list --output "$PRIVATE_RESULTS"
pnpm --filter @repo/e2e capture-docs-media --only timed-list-ambit-line,timed-list-ambit-scatter,timed-list-ambit-burst
```

Set `PRIVATE_RESULTS` and `OPENJII_CAPTURE_STAGING_DIR` to private temporary
folders outside Git before running these commands. The capture helper requires
mode-0700 temporary staging. Inspect every image for identifying metadata before
sharing it. Publish only permitted sanitized images to the PR's separate asset
branch. Never commit the sample, warehouse configuration, browser state or raw
request/response files. The committed synthetic cap fixture remains the check for
100,001 points; do not describe it as a production sample.
