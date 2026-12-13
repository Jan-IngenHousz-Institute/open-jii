import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { access } from "node:fs/promises";
import { createServer } from "node:net";
import { resolve, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { hostedFixture, hostedProcessArgs } from "./hosted-fixture.ts";

// Render the actual production entry with build-only, nonfunctional credentials.
// No real provider or database is needed to render the public login page.
const probe = createServer();
await new Promise((done) => probe.listen(0, "127.0.0.1", done));
const { port } = probe.address();
await new Promise((done) => probe.close(done));
const origin = `http://127.0.0.1:${port}`;
const child = spawn(
  process.execPath,
  hostedProcessArgs(
    ".output/server/index.mjs",
    new URL("./loopback-openjii.mjs", import.meta.url).href,
  ),
  {
    env: {
      PATH: process.env.PATH,
      NODE_ENV: "production",
      HOST: "127.0.0.1",
      PORT: String(port),
      DATABASE_URL: "postgres://build:build@127.0.0.1:1/build",
      ...hostedFixture,
      BETTER_AUTH_SECRET: "build-check-only-never-a-runtime-secret",
      AUTH_PROVIDERS: "github",
      AUTH_GITHUB_CLIENT_ID: "build-check-only",
      AUTH_GITHUB_CLIENT_SECRET: "build-check-only",
      TELEMETRY_SOURCE: "disabled",
      SYNC_INTERVAL_MINUTES: "0",
    },
    stdio: "ignore",
  },
);
const closed = new Promise((done) => child.once("close", done));
try {
  let html;
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    assert.equal(child.exitCode, null, "Production entry exited before rendering");
    try {
      const response = await fetch(`${origin}/login`, {
        signal: AbortSignal.timeout(1000),
      });
      if (response.ok) {
        html = await response.text();
        break;
      }
    } catch {
      /* The listener may not be ready yet. */
    }
    await delay(100);
  }
  assert.ok(html, "Production login page did not render within 20 seconds");
  const styles = [...html.matchAll(/<link\b[^>]*>/g)]
    .filter(([tag]) => /\brel="stylesheet"/.test(tag))
    .map(([tag]) => tag.match(/\bhref="([^"]+)"/)?.[1]);
  assert.ok(styles.length, "SSR login HTML must reference a stylesheet");
  const publicRoot = resolve(".output/public");
  for (const href of styles) {
    assert.ok(href, "Stylesheet link has no href");
    const url = new URL(href, origin);
    assert.equal(url.origin, origin, "Unexpected external stylesheet");
    const file = resolve(publicRoot, `.${decodeURIComponent(url.pathname)}`);
    assert.ok(file.startsWith(`${publicRoot}${sep}`), "Stylesheet escapes public output");
    await access(file);
    const response = await fetch(url, { signal: AbortSignal.timeout(3000) });
    assert.equal(response.status, 200, `SSR stylesheet is unavailable: ${url.pathname}`);
    assert.match(response.headers.get("content-type") ?? "", /^text\/css\b/);
  }
  console.log(`Verified ${styles.length} SSR stylesheet(s) in the runtime image`);
} finally {
  child.kill("SIGKILL");
  await closed;
}
