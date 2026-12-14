import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { runInNewContext } from "node:vm";

import { consentCookieName } from "../../../../packages/analytics/src/browser/consent.ts";

const template = readFileSync(new URL("../canonical.js.tftpl", import.meta.url), "utf8");
const hosts = { dev: "lab.dev.openjii.org", prod: "lab.openjii.org" };
const distribution = "distribution.invalid";
const context = { distributionDomainName: distribution };

function request(host, uri = "/") {
  return { headers: { host: { value: host } }, method: "GET", uri, querystring: {} };
}

for (const [stage, host] of Object.entries(hosts)) {
  describe(stage, () => {
    const source = template
      .replace("${canonical_host}", JSON.stringify(host))
      .replace(/%\{ if !allow_search_indexing \}([\s\S]*?)%\{ endif \}/, "$1")
      .replace(/%\{ if dev \}([\s\S]*?)%\{ endif \}/, stage === "dev" ? "$1" : "");
    const handle = runInNewContext(source + "\nhandler", Object.create(null));

    test("renders the current host with no leftover template directives", () => {
      assert.doesNotMatch(source, /[%$]\{|equipment\.openjii\.org/);
      assert.ok(Buffer.byteLength(source) <= 10240);
    });

    test("keeps the canonical request, method, query and local cookies", () => {
      const input = {
        ...request(host, "/api/auth/callback"),
        method: "POST",
        querystring: { state: { value: "opaque" } },
        cookies: { [`__Secure-better-auth.${stage}.session_token`]: { value: "local" } },
      };
      const original = structuredClone(input);
      assert.equal(handle({ context, request: input }), input);
      assert.deepEqual(input, original);
    });

    test("only the dev edge strips production cookies, including chunks", () => {
      const input = request(host, "/l/example");
      const prod = "__Secure-better-auth.prod.session_token.0";
      input.cookies = {
        [prod]: { value: "synthetic" },
        [consentCookieName(stage)]: { value: "1" },
      };
      const result = handle({ context, request: input });
      assert.equal(Object.hasOwn(result.cookies, prod), stage === "prod");
      assert.equal(result.cookies[consentCookieName(stage)].value, "1");
    });

    test("redirects the distribution hostname before contacting the TLS origin", () => {
      const input = request(distribution, "/_build/example.js");
      const result = handle({ context, request: input });
      assert.notEqual(result, input);
      assert.equal(result.statusCode, 308);
      assert.equal(result.statusDescription, "Permanent Redirect");
      assert.equal(result.headers.location.value, `https://${host}/_build/example.js`);
      assert.equal(result.headers["cache-control"].value, "no-store");
      assert.equal(result.headers["referrer-policy"].value, "no-referrer");
      assert.equal(
        result.headers["x-robots-tag"].value,
        "noindex, nofollow, noarchive, nosnippet, noimageindex",
      );
    });

    test("preserves encoded label paths, repeated parameters and empty values", () => {
      const input = request(distribution, "/l/a%2Fb%20c");
      input.querystring = {
        tag: { value: "one", multiValue: [{ value: "one" }, { value: "two%26three" }] },
        empty: { value: "" },
      };
      const result = handle({ context, request: input });
      assert.equal(
        result.headers.location.value,
        `https://${host}/l/a%2Fb%20c?tag=one&tag=two%26three&empty=`,
      );
    });

    test("a network-path reference and forged headers cannot change the destination", () => {
      const input = request(distribution, "//other.invalid/l/sample");
      input.headers["x-forwarded-host"] = { value: "other.invalid" };
      const result = handle({ context, request: input });
      assert.equal(new URL(result.headers.location.value).origin, `https://${host}`);
      assert.ok(!result.headers.location.value.includes("?"));
    });

    for (const other of [
      "equipment.openjii.org",
      stage === "prod" ? hosts.dev : hosts.prod,
      `${host}.invalid`,
      "other.invalid",
    ]) {
      test(`rejects ${other} without a redirect`, () => {
        const input = request(other);
        input.headers["x-forwarded-host"] = { value: distribution };
        const result = handle({ context, request: input });
        assert.equal(result.statusCode, 403);
        assert.equal(result.headers.location, undefined);
        assert.equal(result.headers["cache-control"].value, "no-store");
      });
    }

    test("missing distribution context cannot authorize a redirect", () => {
      const result = handle({ request: request(distribution) });
      assert.equal(result.statusCode, 403);
      assert.equal(result.headers.location, undefined);
    });
  });
}
