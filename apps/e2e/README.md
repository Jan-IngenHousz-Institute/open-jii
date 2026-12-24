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

The Web E2E workflow runs nightly, on manual dispatch, and on pull requests that change the web E2E
stack. It uses a production build and its standalone server while local development uses `next dev`.
Playwright owns the CI server processes and waits for the backend health check and rendered login
page before authentication starts.

## Tests and artifacts

- `specs/chrome-refresh.spec.ts` covers the authenticated application shell and experiment chrome.
- `specs/workbook-search.spec.ts` covers server-side workbook search and attachment.
- `specs/registration.spec.ts` covers a new account registering and landing on home.
- `scripts/record-maintenance.ts` records maintenance-mode screenshots and video but is not a test.
- `scripts/capture-docs-media.ts` stages documentation screenshots and recordings for `apps/docs`.
- `scripts/capture-ticket-screens.ts` captures the screens a Linear ticket carries.
- `pnpm --filter @repo/e2e test` runs the unit tests for the capture tooling, not the browser suite.

## Calibration specs

`specs/calibration-*.spec.ts` run the seeded calibrations through the calibration wizard against
simulated instruments. `serial-bench/` holds the simulated serial ports, the model of the bench and
each simulated instrument, written from the instrument's firmware. These specs skip unless
`E2E_CALIBRATION=1` is set, and each one records video even when it passes.

- `calibration-minipar-par.spec.ts` runs the manual MiniPAR PAR calibration from Connect to Done.
- `calibration-minipar-spectral.spec.ts` runs the manual spectral calibration to its rejection at
  Review.
- `calibration-minipar-unplug.spec.ts` pulls the MiniPAR in the middle of a run and plugs it back in.
- `calibration-ambit-connect.spec.ts` covers the Connect step of the Ambit factory calibration: the
  simulated Ambit connects as the device under test, and two simulated reference MiniPARs, named
  `Par_REF` and `Emit_LED`, connect in the `par_ref` and `emit_ref` roles. The lamp supply has no
  simulator until the source it should follow is named, so the spec ends with the lamp's role still
  waiting and the run unable to start. The simulated Ambit starts each time its port opens, so it
  prints its ROM log and boot dump first and hears nothing for about 0.9 s. The app discards that
  text and asks `hello` again, whose reply names no serial.
- `calibration-multispeq-led.spec.ts` runs the MultispeQ LED calibration from Connect to Done, with
  a simulated MultispeQ seated on a simulated tool board. The MultispeQ reports its id as four hex
  bytes, and the seed registers the device under that id, so the wizard matches the unit on the
  device's Calibration tab. The platform writes no MultispeQ coefficients, so the run ends approved
  on record, and each LED's fitted line is checked against the one the simulated LED was given.
- `calibration-multispeq-spad.spec.ts` runs the MultispeQ SPAD calibration to a verified write on a
  unit whose memory nobody ever wrote, which prints `nan` where a number belongs.
- `calibration-minipar-no-spectrometer.spec.ts` runs the manual MiniPAR PAR calibration on a unit
  whose firmware found a spectrometer it does not support, and checks that the wizard stops on the
  unit's own reason, `MiniPAR replied unsupported_device_at_0x39`.
- `group-bench.spec.ts` is not a calibration, but runs on the same simulated ports and behind the
  same switch. It registers a MiniPAR and a MultispeQ through the API under new serials, puts them
  in a new group, and connects three units on the group's Bench tab: the MiniPAR, which matches by
  its MAC; the MultispeQ, whose four bytes the operator confirms; and a second MiniPAR nobody
  registered, which is registered to the group on the spot. Each run leaves its group and devices
  in the database.

They need the `iot-devices` flag on in the web server and the backend, which each ask PostHog for
it, and the calibration sandbox that computes the fit. Prepare the database as above.

Sign in first. With any web key other than the example value `phc_0000`, which both applications
read as PostHog switched off, the browser's analytics client starts and calls `/ingest`, which
forwards to hosted PostHog. `fixtures.ts` answers those calls in the browser for every spec, the
sign-in setup's included, so the setup passes with either key. With `pnpm dev:fb` running, write
the seed user's session to `.auth/seed.json`:

```sh
pnpm --filter @repo/e2e exec playwright test --project setup
```

Stop `pnpm dev:fb`, then start these two, each in its own terminal:

```sh
pnpm --filter @repo/e2e flag-server     # switches iot-devices on, at http://127.0.0.1:3399
pnpm --filter calibration-sandbox dev   # computes the fit, at http://localhost:9004
```

Point both applications at the flag server: set `POSTHOG_KEY` and `POSTHOG_HOST` in
`apps/backend/.env`, and `NEXT_PUBLIC_POSTHOG_KEY` and `NEXT_PUBLIC_POSTHOG_HOST` in
`apps/web/.env`. Each host is `http://127.0.0.1:3399`, and each key can be any placeholder other
than `phc_0000`, such as `phc_local`. The backend reaches the sandbox through
`AWS_LAMBDA_CALIBRATION_SANDBOX_ENDPOINT`, whose local value `apps/calibration-sandbox/README.md`
gives. `E2E_FLAG_SERVER_PORT` moves the flag server to another port. Start `pnpm dev:fb` again.

Run the calibration specs one at a time, with the session from the first step and without the
sign-in setup:

```sh
E2E_CALIBRATION=1 pnpm --filter @repo/e2e exec playwright test --project chromium --no-deps specs/calibration-minipar-par.spec.ts
```

The sign-in setup answers the passkey prompt only if it opens within five seconds of signing in. If
a calibration spec then waits out its timeout on the device list with the passkey dialog on screen,
run `--project setup` again.

The nightly Web E2E workflow runs them too: it sets `E2E_CALIBRATION=1`, points both copied env
files at the flag server, and starts the flag server and the sandbox before it builds and runs the
suite.

`pnpm --filter @repo/e2e test` also runs the unit tests under `serial-bench/`.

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
