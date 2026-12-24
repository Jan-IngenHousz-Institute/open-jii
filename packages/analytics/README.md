# @repo/analytics

Generic analytics and feature flag package for both frontend and backend.

## Features

- Feature flag configuration
- PostHog integration (client and server)
- Extensible for other analytics services

## Usage

### Feature Flags

```typescript
import { FEATURE_FLAGS, FEATURE_FLAG_DEFAULTS } from "@repo/analytics";

// Check default value
const isEnabled = FEATURE_FLAG_DEFAULTS[FEATURE_FLAGS.PROTOCOL_VALIDATION_AS_WARNING];
```

### Server-side PostHog

```typescript
import {
  initializePostHogServer,
  isFeatureFlagEnabled,
  FEATURE_FLAGS,
} from "@repo/analytics/server";

// Initialize (once at app startup)
await initializePostHogServer(process.env.POSTHOG_KEY, {
  host: process.env.POSTHOG_HOST,
});

// Check feature flag
const isEnabled = await isFeatureFlagEnabled(FEATURE_FLAGS.PROTOCOL_VALIDATION_AS_WARNING, userId);
```

### Server-side error reports and consent

The web server and the backend report their own errors whatever a visitor chose on the cookie
banner, as operational telemetry: a report never creates or updates a PostHog person. It carries
the signed-in user's id when there is one, and otherwise a fixed id per service (`web-server`,
`backend-server`). It carries where the error happened, never what the user sent: an `AppError`'s
details stay in the backend's own log. Browser errors reach PostHog only once a visitor accepts
analytics cookies: before that the browser sends them cookieless, and the project drops cookieless
events while its server hashing is off (`cookieless_server_hash_mode` in
`infrastructure/modules/posthog`).

Only deployed builds send anything. On a developer's machine the backend (`NODE_ENV` other than
`production`), the web app (`NEXT_PUBLIC_ENVIRONMENT=local`) and a Metro phone build still read
feature flags, but their `before_send` drops every event (`dropEveryEvent` here), since every
environment shares one PostHog project.

### Client-side PostHog

```typescript
import posthog from "posthog-js";
import { createPostHogClientConfig } from "@repo/analytics";

// With reverse proxy (recommended to avoid ad blockers)
const config = createPostHogClientConfig(
  "/ingest",                    // API host - your reverse proxy path
  "https://eu.posthog.com"      // UI host - PostHog domain for toolbar
);
posthog.init(process.env.NEXT_PUBLIC_POSTHOG_KEY, config);

// Direct connection (no proxy)
const config = createPostHogClientConfig(
  "https://eu.i.posthog.com",   // API host - PostHog ingestion endpoint
  "https://eu.posthog.com"      // UI host - PostHog domain for toolbar
);
posthog.init(process.env.NEXT_PUBLIC_POSTHOG_KEY, config);
```

## Targeting an organisation

Every flag evaluation for a signed-in user carries `organization_ids`, the ids of every organisation
they belong to, comma-joined (`flagPersonProperties`). PostHog evaluates with it without storing it,
so organisation targeting applies before the user accepts analytics cookies. The browser adds the
user's `email` only once they accept, and only then are the properties also stored on their PostHog
person; server checks always send the email. Evaluations record no `$feature_flag_called` events,
so checking a flag never creates a person.

Flags are code in `infrastructure/modules/posthog/flags.json`, so a rollout change is a pull request
(see that module's README). To turn a flag on for an organisation's members:

1. In openJII, open the organisation and copy its id from the address bar:
   `/platform/organizations/<id>`.
2. In `flags.json`, add a group to the flag's `filters.groups`:
   `{ "properties": [{ "key": "organization_ids", "type": "person", "value": "<id>", "operator": "icontains" }], "rollout_percentage": 100 }`.
   `icontains` is PostHog's "contains"; `exact` ("is any of") never matches this property.
3. Groups are OR'd, so each further organisation gets its own group.

The change goes live when its pull request merges. Members then get the flag on their next page
load, and backend checks follow within a minute. Adding someone to the organisation in openJII puts
them in the rollout.

The browser identifies a user by id once they accept analytics cookies and evaluates under a
cookieless id before that, while the web server and the backend evaluate under their email. Only
`organization_ids` and `environment` conditions and plain 0% or 100% rollouts give the browser and
the servers the same answer. A rollout between 1% and 99% can show an action in the browser that the backend then
refuses, or hide one it would allow, and so can a condition on `email` until the user accepts
cookies.

## Targeting an environment

Every environment shares one PostHog project. A backend read that no user makes, such as the
platform metrics, evaluates its flag under one fixed id with the backend's `environment`
(`ENVIRONMENT_PREFIX`: `dev`, `prod`, `dr`, or `local`) as its only person property. A group with a
condition on `environment` turns such a flag on in one environment; a plain rollout turns it on in
all of them at once.

A signed-in user's evaluation carries the same `environment`, which the browser and the web server
take from `NEXT_PUBLIC_ENVIRONMENT`. So that group also turns the flag on for every user of that
environment, not only for the reads no user makes.

## Available Feature Flags

- `MULTI_LANGUAGE`: Enable multi-language support
- `PROTOCOL_VALIDATION_AS_WARNING`: Show protocol validation as warnings instead of errors
- `RESEARCH_ASSISTANT`: Give a researcher Ask openJII, the in-app assistant. Off by default. The backend refuses every assistant route without it
- `ASSISTANT_ANSWERS`: Let Ask openJII answer new questions, checked per environment. Off by default, which pauses answers and keeps threads readable. Its payload sets the model, effort and daily questions, see below

### Changing how Ask openJII answers

`assistant-answers` in `infrastructure/modules/posthog/flags.json` holds the settings, and a merged
pull request applies them. The backend picks a change up within a minute, for the next question.

- **Resume or pause:** set `rollout_percentage` to 100 or 0. To cover one environment only, add a
  release condition on the person property `environment`, as `store-experiment-reads` does. In an
  emergency, pause in the PostHog UI first and follow with the pull request, since the next merge
  undoes a change made only there.
- **Payload:** the JSON text under `payloads.true`, for example
  `{"model":"gpt-6-1-terra","effort":"medium","dailyQuestions":40}`. `model` is one of the models
  in `apps/backend/src/assistant/core/assistant-models.ts`, `effort` is `low`, `medium` or `high`,
  and `dailyQuestions` is 1 to 1000 per researcher and UTC day. A missing or invalid value falls
  back to the one in this example and logs `ASSISTANT_SETTING_INVALID`.
