import { expect, it } from "vitest";

import { applyResponseHeaders } from "./response-headers.ts";

it.each([
  ["/login", 200, "text/html"],
  ["/assets/AMB-0001", 307, "text/html"],
  ["/assets", 200, "text/html"],
  ["/_serverFn/session", 200, "application/json"],
  ["/api/auth/get-session", 200, "application/json"],
  ["/_build/missing-12345678.js", 404, "text/html"],
  ["/_build/fallback-12345678.js", 200, "text/html"],
  ["/_build/redirect-12345678.js", 302, "text/javascript"],
])("prevents caching %s (%s)", (pathname, status, contentType) => {
  const response = new Response(null, {
    status,
    headers: {
      "content-type": contentType,
      "cache-control": "public, max-age=31536000, immutable",
    },
  });
  applyResponseHeaders(response, pathname);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("strict-transport-security")).toBe(
    "max-age=31536000; includeSubDomains",
  );
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  expect(response.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
  expect(response.headers.get("permissions-policy")).toBe(
    "camera=(self), microphone=(), geolocation=()",
  );
  expect(response.headers.get("x-frame-options")).toBe("DENY");
});

it("caches only fingerprinted static build files without cookies", () => {
  for (const cookie of [false, true]) {
    const response = new Response("/* build */", {
      headers: { "content-type": "text/javascript", etag: '"build-hash"' },
    });
    if (cookie) response.headers.set("set-cookie", "fixture=value");
    applyResponseHeaders(response, "/_build/main-Abcd1234.js");
    expect(response.headers.get("cache-control")).toBe(
      cookie ? "no-store" : "public, max-age=31536000, immutable",
    );
    expect(response.headers.get("x-frame-options")).toBe("DENY");
  }
});
