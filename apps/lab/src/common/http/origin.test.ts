import { expect, it } from "vitest";

import { isCanonicalOrigin } from "./origin.server.ts";

it("uses the configured HTTPS origin across an internal HTTP hop without trusting forwarded headers", () => {
  const origin = "https://trial.cloudfront.net";
  const request = new Request("http://trial.cloudfront.net/_serverFn/example", {
    headers: {
      "X-Forwarded-Proto": "http",
      "CloudFront-Forwarded-Proto": "https",
      "X-Forwarded-Host": "attacker.example",
    },
  });
  const env = { BETTER_AUTH_URL: origin };
  expect(isCanonicalOrigin(origin, request, env)).toBe(true);
  expect(isCanonicalOrigin("http://trial.cloudfront.net", request, env)).toBe(false);
  expect(isCanonicalOrigin("https://attacker.example", request, env)).toBe(false);
  expect(isCanonicalOrigin("https://trial.cloudfront.net.attacker.example", request, env)).toBe(
    false,
  );
});

it("preserves exact local same-origin matching when no canonical URL is configured", () => {
  const request = new Request("http://localhost:3100/_serverFn/example");
  expect(isCanonicalOrigin("http://localhost:3100", request, {})).toBe(true);
  expect(isCanonicalOrigin("http://localhost:3200", request, {})).toBe(false);
});

it("accepts the Lab canonical origin while retired viewer hosts cannot establish RPC trust", () => {
  const request = new Request("http://origin.equipment.openjii.org/_serverFn/example", {
    headers: {
      "X-Forwarded-Host": "lab.openjii.org",
      "X-Forwarded-Proto": "https",
    },
  });
  const env = { BETTER_AUTH_URL: "https://lab.openjii.org" };
  expect(isCanonicalOrigin("https://lab.openjii.org", request, env)).toBe(true);
  for (const origin of [
    "https://equipment.openjii.org",
    "https://fixture.cloudfront.net",
    "https://lab.openjii.org.attacker.invalid",
    "http://lab.openjii.org",
  ])
    expect(isCanonicalOrigin(origin, request, env)).toBe(false);
});
