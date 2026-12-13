import { expect, it, vi } from "vitest";

import { proxyAnalytics } from "./posthog-ingest.server.ts";

const environment = {
  POSTHOG_KEY: "phc_fixture",
  BETTER_AUTH_URL: "https://equipment.example.org",
  POSTHOG_HOST: "https://eu.i.posthog.com",
  NODE_ENV: "production",
};
function request(
  headers: Record<string, string> = {},
  body = JSON.stringify({ api_key: "phc_fixture", batch: [] }),
) {
  return new Request("http://origin/ingest/e/", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: environment.BETTER_AUTH_URL,
      cookie: "equipment_analytics_consent=1; auth=private",
      authorization: "Bearer private",
      "user-agent": "private",
      "x-forwarded-for": "192.0.2.1",
      ...headers,
    },
    body,
  });
}

it("forwards only event JSON to the fixed EU endpoint and strips browser headers and query", async () => {
  const upstream = vi.fn<typeof fetch>().mockResolvedValue(
    new Response("ok", {
      headers: {
        "set-cookie": "private",
        location: "https://other.example.org",
      },
    }),
  );
  const response = await proxyAnalytics(request(), "e/", environment, upstream);
  expect(response.status).toBe(200);
  expect(response.headers.get("set-cookie")).toBeNull();
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({ status: 1 });
  expect(upstream.mock.calls[0][0]).toHaveProperty("href", "https://eu.i.posthog.com/e/");
  expect(upstream.mock.calls[0][1]).toMatchObject({
    method: "POST",
    headers: { "content-type": "application/json" },
    redirect: "error",
  });
});

it.each([
  ["off", {}, { ...environment, POSTHOG_KEY: "" }, "e/", 404],
  ["no consent", { cookie: "" }, environment, "e/", 403],
  ["withdrawn", { cookie: "equipment_analytics_consent=0" }, environment, "e/", 403],
  [
    "cross origin",
    { origin: "https://other.example.org", "sec-fetch-site": "same-origin" },
    environment,
    "e/",
    403,
  ],
  ["missing origin", { origin: "" }, environment, "e/", 403],
  ["wrong content", { "content-type": "text/plain" }, environment, "e/", 415],
  ["oversized", { "content-length": "300000" }, environment, "e/", 413],
  ["flags", {}, environment, "flags", 404],
  ["replay", {}, environment, "s/", 404],
  ["US destination", {}, { ...environment, POSTHOG_HOST: "https://us.i.posthog.com" }, "e/", 503],
  ["local in production", {}, { ...environment, POSTHOG_HOST: "http://127.0.0.1:3124" }, "e/", 503],
] as const)("fails closed for %s", async (_name, headers, env, path, status) => {
  const upstream = vi.fn<typeof fetch>();
  expect((await proxyAnalytics(request(headers), path, env, upstream)).status).toBe(status);
  expect(upstream).not.toHaveBeenCalled();
});

it("rejects malformed JSON, another project and streamed oversized bodies", async () => {
  const upstream = vi.fn<typeof fetch>();
  for (const body of ["not json", JSON.stringify({ api_key: "other" }), "a".repeat(300000)]) {
    const response = await proxyAnalytics(request({}, body), "e/", environment, upstream);
    expect([400, 413]).toContain(response.status);
  }
  expect(upstream).not.toHaveBeenCalled();
});

it("allows an explicit loopback mock in development and never follows redirects", async () => {
  const upstream = vi.fn<typeof fetch>().mockRejectedValue(new Error("redirect blocked"));
  const response = await proxyAnalytics(
    request(),
    "e/",
    {
      ...environment,
      NODE_ENV: "development",
      POSTHOG_HOST: "http://127.0.0.1:3124",
    },
    upstream,
  );
  expect(response.status).toBe(502);
  expect(upstream.mock.calls[0][0]).toHaveProperty("href", "http://127.0.0.1:3124/e/");
});
