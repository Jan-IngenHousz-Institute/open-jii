import { expect, it } from "vitest";

import { databaseConfig, databaseTimeouts } from "./config.ts";

it("encodes split database credentials and requires verified TLS by default", () => {
  const result = databaseConfig({
    DB_HOST: "db.example.org",
    DB_NAME: "assets",
    DB_USER: "app@user",
    DB_PASSWORD: "fixture:/?#@secret",
  });
  const url = new URL(result.url);
  expect(decodeURIComponent(url.username)).toBe("app@user");
  expect(decodeURIComponent(url.password)).toBe("fixture:/?#@secret");
  expect(result.tls).toBe(true);
  expect(result.caFile).toBe("/app/certs/eu-central-1-bundle.pem");
  expect(databaseConfig({ DATABASE_URL: "postgres://localhost/assets" }).tls).toBe(false);
  expect(() => databaseConfig({})).toThrow("DB_HOST");
});
it("allows managed secret credentials only for split DB settings and keeps full URL precedence", () => {
  const env = {
    DB_HOST: "db.example.org",
    DB_USER: "app",
    DB_NAME: "assets",
    DB_SECRET_ARN: "owned-secret",
  };
  expect(databaseConfig(env).passwordSecretArn).toBe("owned-secret");
  expect(
    databaseConfig({ ...env, DATABASE_URL: "postgres://localhost/assets" }).passwordSecretArn,
  ).toBeUndefined();
  expect(() => databaseConfig({ ...env, DB_SECRET_ARN: undefined })).toThrow(
    "DB_PASSWORD or DB_SECRET_ARN",
  );
});

it("limits idle connections while allowing a paused database time to resume", () => {
  expect(databaseTimeouts({})).toEqual({ idle_timeout: 60, connect_timeout: 60 });
  expect(databaseTimeouts({ DB_IDLE_TIMEOUT_SECONDS: "120" }).idle_timeout).toBe(120);
  for (const value of ["", "0", "-1", "1.5", "60s", "2147484"])
    expect(() => databaseTimeouts({ DB_IDLE_TIMEOUT_SECONDS: value })).toThrow(
      "DB_IDLE_TIMEOUT_SECONDS",
    );
});
