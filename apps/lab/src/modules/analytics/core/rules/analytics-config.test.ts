import { expect, it } from "vitest";

import { publicAnalyticsConfig } from "./analytics-config.server.ts";

it("returns only the public runtime token and defaults to analytics off", () => {
  expect(publicAnalyticsConfig({})).toEqual({ posthogKey: "" });
  for (const key of ["phx_private_fixture", "phs_secret_fixture", "arbitrary-secret"]) {
    expect(publicAnalyticsConfig({ POSTHOG_KEY: key })).toEqual({
      posthogKey: "",
    });
  }
  expect(
    publicAnalyticsConfig({
      POSTHOG_KEY: "  phc_fixture  ",
      BETTER_AUTH_SECRET: "secret",
      POSTHOG_HOST: "https://eu.i.posthog.com",
    }),
  ).toEqual({ posthogKey: "phc_fixture" });
});
