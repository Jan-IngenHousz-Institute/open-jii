import { drizzle } from "drizzle-orm/postgres-js";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import * as schema from "../../../../db/schema.ts";
import { testDatabase } from "../../../../testing/database.ts";
import { createAuth } from "./auth.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
const environment = {
  BETTER_AUTH_SECRET: "fixture-rate-limit-7adab2df94a74115b8d2068b682be364",
  BETTER_AUTH_URL: "http://localhost:3100",
  AUTH_PROVIDERS: "github",
  AUTH_GITHUB_CLIENT_ID: "fixture",
  AUTH_GITHUB_CLIENT_SECRET: "fixture",
};
const url = `${environment.BETTER_AUTH_URL}/api/auth/sign-in/social`;
function request(ip = "192.0.2.10", spoof = "198.51.100.1") {
  return new Request(url, {
    method: "POST",
    headers: {
      origin: environment.BETTER_AUTH_URL,
      "content-type": "application/json",
      "cloudfront-viewer-address": `${ip}:54321`,
      "x-forwarded-for": spoof,
      "x-jii-client-ip": spoof,
    },
    // Invalid input is refused locally, without calling GitHub.
    body: JSON.stringify({}),
  });
}
beforeAll(async () => {
  store = await testDatabase(10, true);
});
afterAll(async () => {
  await store?.dispose();
});

it("shares an enforced sign-in budget across two pools, concurrent calls and a recreated auth instance", async () => {
  const otherClient = store.createSyncClient();
  const log = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const first = createAuth(environment, store.db);
    const second = createAuth(environment, drizzle(otherClient, { schema }));
    expect(Object.hasOwn(first.options.rateLimit ?? {}, "storage")).toBe(false);
    expect(first.options.rateLimit?.customStorage?.consume).toBeTypeOf("function");
    const responses = await Promise.all(
      Array.from({ length: 80 }, (_, i) =>
        (i % 2 ? first : second).handler(request("192.0.2.10", `198.51.100.${i + 1}`)),
      ),
    );
    expect(responses.filter((r) => r.status === 400)).toHaveLength(60);
    expect(responses.filter((r) => r.status === 429)).toHaveLength(20);
    const restarted = createAuth(environment, store.db);
    const refusal = await restarted.handler(request());
    expect(refusal.status).toBe(429);
    expect(refusal.headers.get("content-type")).toContain("application/json");
    expect(Number(refusal.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(refusal.headers.get("cache-control")).toBe("no-store");
    expect(await refusal.json()).toEqual({
      message: "Too many requests. Please try again later.",
    });
    expect(log).toHaveBeenCalledWith("auth_rate_limited");
    // A different actual viewer has a separate budget; spoofed headers cannot choose it.
    expect((await restarted.handler(request("192.0.2.11"))).status).not.toBe(429);
  } finally {
    log.mockRestore();
    await otherClient.end();
  }
});

it("keeps sign-in, callback and ordinary session endpoint budgets separate", async () => {
  const auth = createAuth(environment, store.db);
  for (const path of ["/callback/github", "/get-session"]) {
    const response = await auth.handler(
      new Request(`${environment.BETTER_AUTH_URL}/api/auth${path}`, {
        headers: { "cloudfront-viewer-address": "192.0.2.10:22222" },
      }),
    );
    expect(response.status).not.toBe(429);
  }
});

it("resets expired windows and prunes bounded old buckets without storing raw IP keys", async () => {
  const { authRateLimit } = await import("./rate-limit.server.ts");
  const consume = authRateLimit(store.db).customStorage.consume;
  const rule = { window: 60, max: 2 };
  expect((await consume("192.0.2.30|/test", rule)).allowed).toBe(true);
  expect((await consume("192.0.2.30|/test", rule)).allowed).toBe(true);
  expect((await consume("192.0.2.30|/test", rule)).allowed).toBe(false);
  await store.inspect`UPDATE auth_rate_limits SET expires_at = now() - interval '1 second'`;
  const reopened = await Promise.all(
    Array.from({ length: 10 }, () => consume("192.0.2.30|/test", rule)),
  );
  expect(reopened.filter((r) => r.allowed)).toHaveLength(2);
  await store.inspect`UPDATE auth_rate_limits SET expires_at = now() - interval '2 days'`;
  await consume("192.0.2.31|/test", rule);
  const saved = await store.db.select().from(schema.authRateLimits);
  expect(saved).toHaveLength(1);
  expect(saved[0].key).toMatch(/^[a-f0-9]{64}$/);
});

it("preserves the limiter decision when cleanup fails and skips cleanup on refusals", async () => {
  const { authRateLimit } = await import("./rate-limit.server.ts");
  const consume = authRateLimit(store.db).customStorage.consume;
  const log = vi.spyOn(console, "warn").mockImplementation(() => {});
  await store.inspect`REVOKE DELETE ON auth_rate_limits FROM equipment_runtime`;
  try {
    expect((await consume("cleanup-failure", { window: 60, max: 1 })).allowed).toBe(true);
    expect(log).toHaveBeenCalledExactlyOnceWith("auth_rate_limit_cleanup_failed");
    expect((await consume("cleanup-failure", { window: 60, max: 1 })).allowed).toBe(false);
    expect(log).toHaveBeenCalledTimes(1);
  } finally {
    await store.inspect`GRANT DELETE ON auth_rate_limits TO equipment_runtime`;
    log.mockRestore();
  }
});

it("keeps sixty distinct unbracketed IPv6 viewers out of a shared fallback bucket", async () => {
  const auth = createAuth(environment, store.db);
  const log = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    // Better Auth groups IPv6 by /64, so use sixty distinct /64 prefixes.
    const responses = await Promise.all(
      Array.from({ length: 60 }, (_, i) => {
        const ip = `2001:db8:${(0x100 + i).toString(16)}:1::1`;
        return Promise.all([auth.handler(request(ip)), auth.handler(request(ip))]);
      }),
    );
    expect(responses.flat().map((response) => response.status)).toEqual(Array(120).fill(400));
    expect(log).not.toHaveBeenCalledWith("auth_rate_limited");
  } finally {
    log.mockRestore();
  }
});

it("rejects the next sign-in, return and connect request in a separate Node process", async () => {
  const limits = {
    "sign-in/social": 60,
    "sign-in/openjii": 60,
    "openjii-return": 120,
    "connect/openjii/prepare": 10,
  };
  const auth = createAuth(environment, store.db);
  for (const [path, limit] of Object.entries(limits)) {
    const statuses = await Promise.all(
      Array.from({ length: limit }, async () => {
        const response = await auth.handler(
          new Request(`${environment.BETTER_AUTH_URL}/api/auth/${path}`, {
            method: path === "openjii-return" ? "GET" : "POST",
            headers: request("192.0.2.40").headers,
            body: path === "openjii-return" ? undefined : "{}",
          }),
        );
        return response.status;
      }),
    );
    expect(statuses).not.toContain(429);
  }
  const url = new URL(
    process.env.TEST_DATABASE_URL ??
      "postgres://jii_assets:local-assets-only@localhost:5433/jii_assets",
  );
  url.pathname = `/${store.name}`;
  const result = execFileSync(
    process.execPath,
    [
      fileURLToPath(new URL("../../../../testing/auth-rate-limit-process.ts", import.meta.url)),
      ...Object.keys(limits),
    ],
    {
      env: { ...environment, PATH: process.env.PATH, DATABASE_URL: url.href },
      encoding: "utf8",
      timeout: 60_000,
    },
  );
  expect(result.trim().split("\n")).toEqual(Object.keys(limits).map(() => "429"));
}, 70_000);
