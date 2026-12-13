import { randomBytes } from "node:crypto";

import { hostedFixture } from "../scripts/hosted-fixture.ts";

// Exercise the production build on loopback without credentials or upstream traffic.
Object.assign(process.env, hostedFixture, {
  NODE_ENV: "production",
  AUTH_PROVIDERS: "openjii",
  BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
  HOST: "127.0.0.1",
  PORT: new URL(process.env.BUILT_SERVER_ORIGIN).port,
  NOTIFICATIONS_DELIVERY: "disabled",
  TELEMETRY_SOURCE: "disabled",
  SYNC_INTERVAL_MINUTES: "0",
});
await import("../scripts/loopback-openjii.mjs");
