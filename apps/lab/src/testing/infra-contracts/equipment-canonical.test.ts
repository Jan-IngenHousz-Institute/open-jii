import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

function templateSource() {
  return readFileSync("../../infrastructure/modules/lab/canonical.js.tftpl", "utf8");
}

function invoke(request: object, dev = false, indexing = false) {
  const source = templateSource()
    .replace(
      /\$\{canonical_host\}/,
      JSON.stringify(dev ? "lab.dev.openjii.org" : "lab.openjii.org"),
    )
    .replace(/%\{ if !allow_search_indexing \}([\s\S]*?)%\{ endif \}/g, indexing ? "" : "$1")
    .replace(/%\{ if dev \}([\s\S]*?)%\{ endif \}/g, (_match, header) => (dev ? header : ""));
  return runInNewContext(`${source}\nhandler(event)`, {
    event: {
      request,
      context: { distributionDomainName: "default.cloudfront.net" },
    },
  });
}

describe("Lab canonical CloudFront function", () => {
  it("renders both cookie and indexing conditions", () => {
    const template = templateSource();
    expect(template.match(/%\{[^}]*\}/g)).toEqual([
      "%{ if dev }",
      "%{ endif }",
      "%{ if !allow_search_indexing }",
      "%{ endif }",
    ]);
    expect(template).not.toContain("equipment.openjii.org");
  });
  it.each([false, true])("sets redirect indexing policy when dev=%s", (dev) => {
    const response = invoke(
      {
        uri: "/",
        headers: { host: { value: "default.cloudfront.net" } },
        querystring: {},
      },
      dev,
    );
    expect(response.headers["x-robots-tag"]?.value).toBe(
      "noindex, nofollow, noarchive, nosnippet, noimageindex",
    );
  });
  it("omits the robots header when production indexing is approved", () => {
    const response = invoke(
      { uri: "/", headers: { host: { value: "default.cloudfront.net" } }, querystring: {} },
      false,
      true,
    );
    expect(response.headers["x-robots-tag"]).toBeUndefined();
  });
  it("permanently redirects the default host preserving encoded paths and repeated query values", () => {
    const response = invoke({
      method: "POST",
      uri: "/assets/ABC%2F001",
      headers: {
        host: { value: "default.cloudfront.net" },
        "x-forwarded-host": { value: "attacker.invalid" },
      },
      querystring: {
        tag: {
          value: "a%20b",
          multiValue: [{ value: "a%20b" }, { value: "%2F" }],
        },
        empty: { value: "" },
      },
    });
    expect(response.statusCode).toBe(308);
    expect(response.statusDescription).toBe("Permanent Redirect");
    expect(response.headers.location.value).toBe(
      "https://lab.openjii.org/assets/ABC%2F001?tag=a%20b&tag=%2F&empty=",
    );
    expect(response.headers["cache-control"].value).toBe("no-store");
  });
  it("redirects to the fixed authority with no dangling query marker", () => {
    const response = invoke({
      method: "GET",
      uri: "//attacker.invalid/path",
      headers: { host: { value: "default.cloudfront.net" } },
      querystring: {},
    });
    expect(new URL(response.headers.location.value).origin).toBe("https://lab.openjii.org");
    expect(response.headers.location.value).not.toContain("?");
  });
  it("passes Lab requests through without a redirect or cookie/method changes", () => {
    const request = {
      method: "POST",
      uri: "/api/auth/callback/github",
      headers: { host: { value: "lab.openjii.org" } },
      querystring: {},
      cookies: { session: { value: "fixture" } },
    };
    expect(invoke(request)).toBe(request);
    expect(request.headers.host.value).toBe("lab.openjii.org");
  });
});

it.each(["attacker.invalid", "other.cloudfront.net", "equipment.openjii.org"])(
  "Lab edge refuses unrecognized host %s before origin fetch",
  (host) => {
    const response = invoke({
      method: "GET",
      uri: "/",
      headers: { host: { value: host } },
      querystring: {},
    });
    expect(response.statusCode).toBe(403);
    expect(response.headers.location).toBeUndefined();
  },
);
it("default-host requests terminate in a 308 before they can reach the TLS origin", () => {
  const request = {
    method: "POST",
    uri: "/_server/test",
    headers: { host: { value: "default.cloudfront.net" } },
    querystring: {},
  };
  const result = invoke(request);
  expect(result).not.toBe(request);
  expect(result.statusCode).toBe(308);
  expect(result.headers.location.value).toBe("https://lab.openjii.org/_server/test");
});
