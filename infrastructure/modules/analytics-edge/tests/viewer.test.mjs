import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import {
  acceptanceName,
  consentCookie,
  consentCookieName,
} from "../../../../packages/analytics/src/browser/consent.ts";

const read = (file) => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const names = JSON.parse(read("consent.json"));
const template = read("viewer.js.tftpl");

function viewer(environment, gate = true) {
  const code = template
    .replace("${cookie}", JSON.stringify(names[environment]))
    .replace(/%\{ if gate ~\}\n([\s\S]*)%\{ endif ~\}\n/, gate ? "$1" : "");
  assert.ok(Buffer.byteLength(code) <= 10240);
  return runInNewContext(code + "\nhandler");
}

function event(path, cookies, method = "POST") {
  return {
    request: {
      uri: "/ingest" + path,
      method,
      cookies,
      headers: {
        authorization: { value: "private" },
        referer: { value: "private" },
        origin: { value: "https://example.invalid" },
        "content-type": { value: "application/json" },
      },
      querystring: path === "/flags/" ? { v: { value: "4" } } : {},
    },
  };
}

for (const stage of ["prod", "dev"]) {
  const name = consentCookieName(stage);
  const handle = viewer(stage);
  const accepted = { value: "1" };
  const declined = { value: "0" };
  test(stage + " uses the shared cookie and passes a single acceptance", () => {
    assert.equal(names[stage], name);
    for (const path of ["/s/", "/s/batch"]) {
      const result = handle(event(path, { [name]: accepted, session: { value: "private" } }));
      assert.equal(result.uri, path);
      assert.deepEqual(Object.keys(result.cookies), []);
    }
  });
  for (const [description, cookies] of Object.entries({
    missing: {},
    declined: { [name]: declined },
    invalid: { [name]: { value: "01" } },
    duplicate: { [name]: { value: "1", multiValue: [accepted, accepted] } },
    conflict: { [name]: { value: "1", multiValue: [accepted, declined] } },
    reversed: { [name]: { value: "0", multiValue: [declined, accepted] } },
    timestamp: { [name + "_out_at"]: accepted },
    other: { [consentCookieName(stage === "dev" ? "prod" : "dev")]: accepted },
  })) {
    test(stage + " refuses " + description + " consent", () => {
      for (const path of ["/s/", "/s/batch"]) {
        const result = handle(event(path, cookies));
        assert.equal(result.statusCode, 403);
        assert.equal(result.headers["cache-control"].value, "no-store");
      }
    });
  }
  test(stage + " never treats the acceptance timestamp as a choice or forwards it", () => {
    const marker = acceptanceName(consentCookie(stage));
    for (const value of [String(Date.UTC(2026, 0, 1)), "1"]) {
      const timestamp = { [marker]: { value } };
      assert.equal(handle(event("/s/", timestamp)).statusCode, 403);
      assert.equal(handle(event("/s/", { ...timestamp, [name]: declined })).statusCode, 403);
      const forwarded = handle(event("/s/", { ...timestamp, [name]: accepted }));
      assert.equal(forwarded.uri, "/s/");
      assert.deepEqual(Object.keys(forwarded.cookies), []);
    }
  });
  test(stage + " keeps legacy clients working until enforcement", () => {
    assert.equal(viewer(stage, false)(event("/s/", {})).uri, "/s/");
    assert.equal(handle(event("/s/", {}, "GET")).uri, "/s/");
  });
}

const assets = [
  "lazy-recorder",
  "web-vitals-with-attribution",
  "dead-clicks-autocapture",
  "toolbar",
];
for (const [method, paths] of [
  ["POST", ["/e/", "/i/v0/e/", "/flags/", "/some/s/other", "/stats"]],
  ["GET", ["/array/project/config", ...assets.map((asset) => "/static/1.458.9/" + asset + ".js")]],
]) {
  for (const path of paths) {
    test(method + " " + path + " preserves the path and query without private headers", () => {
      const result = viewer("prod")(event(path, { session: { value: "private" } }, method));
      assert.equal(result.uri, path);
      assert.equal(result.method, method);
      assert.deepEqual(result.querystring, path === "/flags/" ? { v: { value: "4" } } : {});
      assert.deepEqual(Object.keys(result.cookies), []);
      assert.deepEqual(Object.keys(result.headers).sort(), ["content-type", "origin"]);
    });
  }
}

test("the installed SDK finishes a refusal and queues a temporary failure", (t) => {
  const sdk = createRequire(
    new URL("../../../../packages/analytics/package.json", import.meta.url),
  );
  assert.equal(sdk("posthog-js/package.json").version, "1.458.9");
  const { RetryQueue } = sdk("posthog-js/lib/src/retry-queue");
  const dispatch = sdk("posthog-js/lib/src/request-dispatch");
  const queue = new RetryQueue({});
  let response = viewer("prod")(event("/s/", {}));
  const completed = [];
  t.mock.method(dispatch, "sendRequest", (_, __, done) => done(response));
  t.mock.method(queue, "_poll", () => {});
  const send = () =>
    queue.retriableRequest({ url: "/ingest/s/", callback: (r) => completed.push(r.statusCode) });
  send();
  assert.equal(queue.length, 0);
  assert.deepEqual(completed, [403]);
  response = { statusCode: 503 };
  send();
  assert.equal(queue.length, 1);
  assert.deepEqual(completed, [403]);
});

test("DR follows the production rollout and selects the primary cookie", () => {
  const config = (path) => JSON.parse(read("../../env/" + path + ".auto.tfvars.json"));
  const prod = config("prod/lab").analytics_recording_gate;
  assert.equal(typeof prod, "boolean");
  assert.equal(config("dr/analytics").analytics_recording_gate, prod);
  const root = read("../../env/dr/main.tf");
  assert.match(root, /analytics_recording_gate += var.analytics_recording_gate/);
  assert.match(root, /analytics_environment += var.primary_environment/);
});
