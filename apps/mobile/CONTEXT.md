# Mobile — Domain Context

Living glossary for the Field Companion (mobile app). Terms used in code, tests, PRs, and ADRs must match this file. When code introduces a concept that isn't here, add it here first.

---

## Core entities

### Measurement

A single sample produced by a measurement device for a given experiment + protocol, optionally accompanied by user-answered questions, macro output, and annotations. Persisted locally in SQLite (`shared/db/measurements-storage.ts`) before any cloud upload is attempted.

### Status

The lifecycle of a stored Measurement on-device:

- **pending** — saved locally, not yet acknowledged by the cloud. May be sitting in the Outbox, paused offline, or waiting for boot rehydration.
- **successful** — broker (AWS IoT) has acknowledged receipt (QoS 1 PUBACK).
- **failed** — Outbox has exhausted its retry policy. Requires user action (or next foreground rehydrate) to retry.

There is no `uploading` status — in-flight state lives in the Outbox's in-memory scheduler, not the DB. `Outbox.isProcessing(id)` answers "is this row currently being attempted."

### Topic

The MQTT destination string that routes a Measurement to the correct AWS IoT rule. Built by `getMeasurementMqttTopic({ experimentId })` on the lean 7-segment ingest shape: the shared `@repo/api` prefix transform plus `mobile/{appVersion}/{thingName}`, where the thing name is this phone's registered device identity (also the MQTT client id). Protocol attribution rides in the payload as `protocol_id`, which is optional — question-only uploads (no device sample) omit it entirely. Topics are frozen per row at save time, so rows queued by older builds keep their legacy 8-segment topics and drain through the transitional channel.

### Workbook run

Every upload made from a workbook flow carries a `workbook_run_id`. One UUID identifies one complete workbook attempt, so sequential measurement nodes and every device result in a Multi-scan round share it until the flow starts its next iteration. Retrying or revisiting a step keeps the current run ID and can produce multiple rows for the same position; `(workbook_run_id, macro_id)` is therefore not a unique key. There is no run entity locally or server-side and no batched publish; the Outbox still sends independent messages whose shared ID provides the correlation.

---

## Devices

### Device registry

The `Map<Device.id, connection>` in `device-connection-manager/serial-port-connection.ts` that holds all open USB serial ports (replacing the former single-connection module variables). USB only — Bluetooth Classic remains max one device. Insertion order = connect order.

### Primary device

The first connected device (first Device registry entry, or the lone Bluetooth device). Legacy single-device surfaces — battery chip, home card, BT flows, `useConnectedDevice()` — bind to it.

### Multi-scan

Running one protocol on all connected devices in parallel (`Promise.allSettled` semantics). Outcomes are per-device; partial failure is allowed — the user can continue with the successful Measurements or retry only the failed devices. Per-device battery tracking is deferred: only the Primary device's battery is stored.

### Transport exclusivity

At any time the app holds up to N USB devices OR exactly one Bluetooth Classic device, never a mix. Connecting on one transport disconnects the other.

### Registering a sensor

A field operator registers a connected Ambit, MiniPAR or MultispeQ to one of their organizations from its row on the Devices sheet (`connection/components/device-sheet/sensor-registration-action.tsx`). The row asks the lookup by family and serial (`GET /api/v1/devices/lookup`) whether anyone the operator can see holds the sensor, and shows **Not registered** and **Register** only when the answer is no. The phone never reads the device list. Offline, or before the lookup has answered, the row shows neither. A lookup that failed says so on the row with a retry, unless an earlier answer is still held. Each sensor on a USB hub has its own row and its own lookup. The row asks again each time the sheet opens, since the sensor may have been registered or deleted elsewhere meanwhile.

The serial the row asks with (`connection/domain/sensor-registration.ts`):

- MiniPAR: the MAC its identity carries. A MiniPAR registered before its firmware reported a MAC holds a serial nothing can be held against, so when the MAC matches no device the lookup also answers the MiniPARs the operator can see under such a serial (`uncomparable`). Retired ones are left out. With any of them only the operator can tell, so the row offers **Choose device**, which lists them by name and serial, beside **Register**. The choice is held in memory by the serial the sensor reports (`connection/stores/use-sensor-choice-store.ts`), stands only while the lookup still answers its device, and changes nothing on the record. It belongs to the person who made it, so `shared/composition/session-cleanup.tsx` drops it once they are no longer the one signed in, on a sign-out and on a refused session alike. Memory-only state that belongs to a person is cleared there.
- Ambit: the serial its identity carries, otherwise the one it answers over INFO (`readSerialOverInfo` in `@repo/iot`), as Write to device asks it.
- MultispeQ over Bluetooth: the full address the phone connected to (the Device ops `address`), never the four bytes it reports.
- MultispeQ over USB: only the four bytes it reports, which are never a registration key. The lookup answers which registered MultispeQs they fit; with no fit, Register asks for the full Bluetooth address, which must hold the four bytes at one end (`multispeqAddressHolds`).

Register calls `POST /api/v1/devices` and never waits for a connection: offline it says so and registers nothing. A refusal arrives with a reason code and its values, and the phone words it itself. Registering creates no AWS thing and issues no credentials. The phone's own registration (`shared/composition/ensure-device-registered.ts`) is a separate act.

### Calibrating a sensor

A field operator calibrates a registered sensor from its row on the Devices sheet (`connection/components/device-sheet/sensor-calibration-action.tsx`). The row offers **Calibrate** only when the **Calibrate gate** (`calibration/domain/calibrate-gate.ts`) is open: the phone is online, the transport is real (the Device ops `calibrates` column, false for a mock device), the sensor is registered as exactly one device or the operator has chosen which one it is (`deviceOfSensor`), and the operator holds Can edit on it (`capabilities.canManage` on the device's detail). Otherwise the row says why before any run starts: offline, simulated, a MultispeQ over USB whose four bytes fit several registered ones, a device marked as a bench reference, or no Can edit and who can give it. A check of the switch or of Can edit that failed says so with a retry. Closing a run waits for its write, but not once the sensor went away, and a screen can also go away by itself, as on a sign-out, so `calibration/stores/use-sensor-write-store.ts` holds the sensor, by registered device, while commands are being sent to it, and only that sensor's row says so. While a run's screen is open (`calibration/stores/use-open-run-store.ts`), no row offers Calibrate: the sheet also opens over that screen to reconnect its sensor, and a second run there could drive the sensor the first one waits for.

**Calibrate** opens a sheet of the family's released calibrations the operator can open, each at the released version whose firmware range holds what the sensor reported (`calibration/hooks/use-calibration-offer.ts`). It offers only those whose procedure's one instrument is the sensor under test and which leave its name alone (`needsNoBench`); the rest run on the web bench. A calibration the version route refuses is listed with the refusal's sentence. The list comes from the server, so a newly released calibration appears with no app release.

A **Calibration session** (`calibration/domain/calibration-session.ts`, the run screen at `/calibration/run`) passes through capturing, recording, reviewing, confirming, writing and checking:

- Capturing: the shared procedure interpreter reads the sensor through the driver its connection bound (`DeviceCommandExecutor.calibrationDriver()`). The phone drives no bench instrument.
- Recording: the run goes to the server at the version it ran, with the firmware and serial the sensor reported, and the server computes its fit inside that request, which therefore has its own time limit (`CREATE_RUN_TIMEOUT_MS`).
- Reviewing: each block's fit and verdict, with the checks it failed worded from their codes (`calibration/domain/block-reasons.ts`), then **Approve and write** or **Reject**. A decision that got no answer can be made again, because the server answers the same decision by the same person with what it already holds. An approval answered with a calibration replaced since ends the session as refused.
- Confirming: the **Write confirmation** names the device and its registered serial, and refuses to write to a sensor that reports another serial. A sensor that came back on another USB port is followed there, never replaced by another sensor (`calibration/domain/run-connection.ts`). A write that could not start comes back here with the reason (`writeObstacle`), since the calibration is approved and waits.
- Writing: the calibration is read again before the first byte, and only the blocks still in force are written. With none in force nothing is written, and the session ends as refused by the later approval. A read that fails does not stop the write. The shared `writeCalibrationBlocks` then writes each block and reads it back, and the write is reported before any check.
- Checking: the procedure's verify steps read the sensor with what it now holds.

The run screen asks for the version each time it opens and keeps none from an earlier run. The session holds the version the operator started with (`version`), and every later step, resends included, uses that one. A version released meanwhile is for the next run.

A session ends as written, partly written, unverified, partly sent, not written, replaced, unrecorded, unsubmitted, rejected, cancelled, disconnected, refused or failed. Only written is complete (`isSessionComplete`). What the session's writes left on the sensor decides its end (`writeReach` over `standingWrites`): not written means the sensor holds nothing of the calibration, because no write command was sent or the earlier values were given back and read back, and partly sent means that of some blocks. A sensor an earlier run left half written still holds that, so not written says that an earlier warning stands. Partly written and unverified mean the sensor may hold part of the new calibration, so they warn against measuring with it. **Write again** (`canWriteAgain`) is offered for any block still in force that a write tried and did not verify, whether or not the sensor may hold part of it. The answer to the report says which blocks are in force by then: a block on the sensor that it calls replaced ends the session as replaced, never as written, and is named with the advice to write the calibration that replaced it. An unrecorded write offers it by the same rule, unless a later approval replaced the calibration, and its unsent report goes out once more before the new write starts. When that report finds the calibration replaced, nothing more is written and the session ends with that reason. A write the sensor went away from is reported like any other, with the command it stopped at, and ends as partly written or unverified. Closing a run while it writes waits for the write and its report, starts no check, and stays on the end when that is not written. A sensor that goes away during the write ends the wait: the screen closes with an alert that the sensor may hold part of the calibration. A write outlives a screen that goes away by itself, so each run has a session store of its own. A run closed or stopped with the sensor's light still on names the sensor, and stays on its end until it is closed again; when its screen went away by itself, an alert names it. A stop while the last reading is taken, or while the sensor is put to rest after it, ends the run as stopped, and nothing is asked of the operator from then on. The session is not persisted: a run the phone was killed in stays on the server as it was left. The phone captures no run offline, since the server computes the fit. A refusal arrives with a reason code and its values, and the phone words it itself (`calibration/hooks/use-refusal-sentence.ts`). A refusal is final, including one whose code the phone does not know, which shows the server's own sentence: only a lost connection or a server failure offers to send again (`canSendAgain` in `calibration/domain/calibration-refusal.ts`).

A sensor's **Calibration history** (`/calibration/history/[deviceId]`) shows the calibration in force and every run. A block whose last write was not verified says so before anything else, whether or not an earlier write of it was. Each run opens its **Run report** (`/calibration/report/[runId]`), which gives the run's status in the row's words. The report does not know what was in force before the run, so it does not compare with it. Both ask again each time they open and show what is cached until the answer; without either, they say the phone is offline, or that the read failed with a retry (`calibration/domain/screen-reads.ts`).

---

## Upload pipeline

### Publish

The act of sending one payload to one MQTT topic via the shared Transport. Returns a promise that resolves when the broker acks the message (QoS 1) or rejects with a typed error. **Publish is a transport-level concept.** It says nothing about local persistence or retry.

### Upload

The end-to-end act of getting a stored Measurement onto the cloud: save → enqueue → worker reads payload → publish → mark successful. **Upload is an orchestration-level concept.** Callers see "save + enqueue"; the rest lives behind the Outbox.

### Outbox

Module-singleton orchestrator that drives `pending` and `failed` Measurement rows to the broker. Wraps `@tanstack/pacer` AsyncQueuer at concurrency 8. Holds measurement IDs only — the DB is the source of truth for payloads.

Responsibilities:

- Discover work: scan `status="pending"` / `status="failed"` on cold start and on app foreground (rehydrate).
- Schedule: per-row retry via AsyncRetryer (3 attempts, 1s/4s/15s backoff). Exhaustion marks the row `failed`.
- Pause on offline (single network listener), resume on reconnect.
- Status transitions: `pending`/`failed` → `successful` on PUBACK.
- Own all upload-progress reactivity. No sibling "outbox state" module — the Outbox is the single source.

Reactive surface (all subscribe APIs return an unsubscribe fn):

- `isProcessing(id): boolean` — snapshot read.
- `subscribeProcessing(id, cb)` — wakes only listeners watching that id. Backed by an internal `Map<id, Set<cb>>`. Settling id X wakes X's listeners only, not all N visible rows.
- `subscribeSettled(cb: (items: ReadonlyArray<{ id, status }>) => void)` — batched. A burst of PUBACKs inside one JS turn collapses to a single dispatch via an internal `@tanstack/pacer` `Batcher` (`wait: 0`). The event carries the terminal status, so downstream consumers don't re-read the DB.
- `getSnapshot(): { isUploading, count }` + `subscribeSnapshot(cb)` — for toolbars / tab badges.

Pattern reference: transactional Outbox (Chris Richardson). The `_client_id` field embedded in the wire payload is the dedup key for a re-publish after a crash between PUBACK and `markAsSuccessful`. Bronze keeps it and silver derives the measurement's row id from it, so a re-publish lands as a second row with the same id, which exports and the serving store keep once.

### Measurement list cache

The react-query cache that backs the Recent Measurements list. Keyed by filter (`["measurements", "list", filter]`), plus sibling keys for status counts and the pending-or-failed lookup.

`features/recent-measurements/services/measurement-list-cache.ts` is the single home of:

- `queryKeys` — the canonical key builder. Every consumer (hooks, bridge, invalidations) goes through it.
- `applySettledPatchBatch(queryClient, items)` — pure cache mutator. Given `{id, status}[]` from the Outbox, flips row status in cached pages (or drops the row when status no longer matches the page's filter), updates status counts, and patches the pending-or-failed key. **No SQLite reads.** Unchanged rows keep their object refs so memo'd list items skip re-renders.

The patcher is pure (queryClient + items in, mutations out). Unit-testable without rendering hooks.

### Outbox bridge

The wire from Outbox settled events to the Measurement list cache. Lives in `features/recent-measurements/services/outbox-to-query-cache-bridge.ts`, mounted **once** at the app root (`app/_layout.tsx`) via `mountOutboxBridge(queryClient)`, which returns an unmount fn.

Always-on. Same fresh cache for Recent + Home tab. No per-screen focus gate. Cost per burst = one `setQueryData` per affected query per microtask, no DB.

Tests substitute a fake Outbox (emit settled events) and a fresh `QueryClient`.

### Transport

The thin MQTT seam. One paho-mqtt client per Transport instance, lazily connected on first publish, idle-disconnected after 30 seconds, reconnected lazily on the next publish after a disconnect.

Interface: `publish(topic, payload): Promise<void>` — resolves on PUBACK, rejects on timeout / disconnect / broker-side error. Plus lifecycle: `destroy`. Owns its own connection state; callers never call `connect`.

Transport does NOT retry. A failed publish rejects. The Outbox decides whether to re-attempt. This makes the Outbox the single home of the retry schedule.

Throws typed errors: `{ kind: "PublishError" | "Disconnected" | "Timeout" | "CredentialError" }`. Callers (the Outbox worker) map `kind` to retryable / terminal via `isRetryableMqttError`.

Constructor takes a `transportFactory` so tests inject a fake instead of mocking paho-mqtt + AWS SDK.

---

## Organizations

### Organization directory

`GET /api/v1/search?view=organization&scope=all` returns every public organization and the private ones the caller belongs to. Personal workspaces never appear. The server searches and orders the directory without pagination.

For older servers, the app retries `GET /api/v1/organizations` if a request without a keyword returns 400 or if search returns global results instead of the directory.

### Membership status

`none | pending_request | member`, carried on every organization read. The only source of the caller's join state; there is no local pending flag and no "my requests" list.

### Join request

The requester's ask to enter a public organization, with an optional message. Created and cancelled by organization id. Decided on web by owners and admins; approval admits as `member`.

---

## Experiments

### Join code

An organizer-issued bearer code for one public experiment, shown as `XXXX-XXXX` and also printed as a QR. Redeeming it grants Can view — the tier that lets someone measure — with no approval step. One code is active per experiment at a time; it expires on the organizer's chosen preset, or when they revoke or regenerate it. Anyone who already joined keeps their access.

### Experiment membership status

`none | pending_request | member`, carried on experiment list rows and on the access read. `member` means the caller can contribute, not merely read. It is the only source of the caller's join state: no local pending flag, no optimistic flip after joining.

### Discover directory

The paginated `scope: "all"` listing of experiments: everything the caller can read, own experiments first when browsing and by relevance when searching. Searched and paged server-side, never filtered locally.

---

## Architecture conventions

### Boundaries

Feature folders (`features/<f>/`) expose their `hooks/`, `stores/`, `services/`, `utils/` and types; `screens/` and `components/` are private to the feature. `shared/` may never import from `features/` — except `shared/composition/`, the sanctioned wiring layer (and test files, which wire features the way composition does). Enforced by `no-restricted-imports` blocks in `eslint.config.mjs`; the legacy lists there only shrink.

### Domain modules

Pure rules live in `features/<f>/domain/` as per-transition functions returning `Partial<State>` plus derivation predicates; zustand stores are thin wrappers whose actions delegate (`nextStep: () => set(nextStepState)`). Reference implementations: `measurement-flow/domain/flow-transitions.ts` + `domain/iteration.ts`, `calibration/domain/calibration-session.ts`. Imperative multi-store orchestration goes in a feature service (`measurement-flow/services/flow-actions.ts`: `advanceWithAnswer`, `teardownFlow`). Components never run logic over `getState()`.

### Flow session persistence

The two flow stores are persisted at `measurement-flow-storage` (persist `version: 3`) and `flow-answers-storage` (`version: 1`); their `partialize` output is the wire format, locked by `flow-store-persistence.test.ts`. Renaming/removing a persisted field without a version bump + real `migrate` silently wipes a paused field flow. Persisted `flowNodes` omit protocol/macro snapshot code; it is written once per flow to `measurement-flow-snapshots-storage` (`version: 1`), and `useResumeSnapshotHydration` re-attaches it on cold-start resume before the flow is interactive. Flows persisted at v2 or earlier are dropped on upgrade (v2 carried the code inside `flowNodes` with no snapshots store behind it). Cross-store consistency after hydration is enforced by `stores/flow-rehydration-guard.ts`, mounted at boot.

### Device ops

`connection/services/device-connection-manager/device-connection.ts` holds the single `Record<DeviceType, ops>` decision table over transports (connect/disconnect/unpair/createExecutor/address/calibrates). Nothing else switches on `device.type`. Frame parsing is one shared `parseMultispeqFrame` for every transport. Disconnect detection (native event + query-cache subscriber) is `mountConnectionLifecycle`, mounted once at boot like the Outbox bridge. Battery is the react-query cache via `useBatteryLevel`, with no store mirror.

### Composition root

`shared/composition/` is where singletons are built and features are wired together: `upload.ts` (Transport→Outbox), `app-providers.tsx` (provider pyramid), `app-bootstrap.tsx` (boot effects: outbox bridge, connection lifecycle, rehydration guard, auth-wiring side effect), `auth-wiring.ts` (fetcher 401 seam), `prefetch-offline-data.ts`, `claim-offline-data.ts` (clears saved data when a different account signs in). The expo-router layer stays thin.

### User-facing strings

No hardcoded user-visible English. Toasts/alerts resolve through i18n (`useTranslation` in hooks/components, `i18n.t` in services) with keys in BOTH `en-US` and `nl-NL`. Error feedback lives in hooks/mutation callbacks, not component bodies; the global `QueryCache.onError` shows `error.body.message` when the API provided copy and a translated generic otherwise.

---

## External systems referenced

### AWS IoT Core

Managed MQTT broker that ingests measurements. Reached via a Cognito-signed WebSocket URL. Receives QoS 1 publishes. It does not deduplicate; the pipeline gives a re-published record the same row id from its embedded row UUID.

### Cognito Identity Pool

Provides short-lived AWS credentials used to sign the MQTT WebSocket URL. Credentials are cached in `aws-iot-auth.ts` (identity-id + creds + SigV4 signed URL) and refreshed before expiry. The PahoSession factory imports from there; nothing else does.

### paho-mqtt

The MQTT-over-WebSocket client library wrapped by `mqtt-paho-session.ts`. The Transport never touches paho directly — it goes through `PahoSession`.

### `@tanstack/pacer`

Provides the AsyncQueuer (concurrency + reactive state) and AsyncRetryer (per-item retry with backoff) primitives. The Outbox uses both. Transport does not — its reconnect is lazy on the next publish, not a separate retry loop.

---

## Vocabulary discipline

- Don't say "MQTT connection" in product/UX copy — say "Upload connection."
- Don't say "queue lock" or "claim" — those concepts were the previous design's DB soft-lock and no longer exist.
- Don't say "MqttPublisher", "publisher pool", "slot", or "held queue" — that pool layer was removed; there is one Transport, one paho client. The Outbox is the only queue.
- Don't say "UploadQueue" — the durable concept is **Outbox**; the in-memory scheduler is an implementation detail of it.
- Don't say "outbox-state" or "outbox state module" — upload-progress reactivity is part of the **Outbox** itself. There is no sibling module.
- "Concurrency" refers to Outbox pipeline depth, not "how many MQTT connections" (there is only ever one).
- A "burst upload" = many Measurements enqueued at once after offline → online transition.
- Don't say "settle bridge useEffect on the Recent screen" — the **Outbox bridge** is mounted once at the app root.
- Say "Request to join", not "apply" or "subscribe". The pending tag reads "Requested".
- An unregistered sensor's tag reads **Not registered** and its action **Register**. Never say "registry" for a sensor's record: the **Device registry** is the map of open USB ports.
- A registered sensor's action reads **Calibrate**; a computed run's decisions read **Approve and write** and **Reject**.
- Say **in force** for the calibration the platform holds as current, and **written** only for coefficients verified on the sensor. A calibration in force may be on record only.
- Never call a calibration session done, finished or complete unless it ended written.
