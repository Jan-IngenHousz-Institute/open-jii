import { afterEach, describe, expect, it, vi } from "vitest";

import { dropEveryEvent } from "@repo/analytics";

import { POSTHOG_SERVER_CONFIG, isDeployedBuild } from "./posthog-config";

describe("a build on a developer's machine", () => {
  it("sends PostHog nothing from the server", () => {
    // Tests run as local, like a developer's machine.
    expect(isDeployedBuild).toBe(false);
    expect(POSTHOG_SERVER_CONFIG.before_send).toBe(dropEveryEvent);
  });
});

describe("a deployed build", () => {
  afterEach(() => {
    vi.doUnmock("~/env");
    vi.resetModules();
  });

  it("sends the server's errors as they are", async () => {
    vi.resetModules();
    vi.doMock("~/env", () => ({
      env: {
        NEXT_PUBLIC_ENVIRONMENT: "dev",
        NEXT_PUBLIC_POSTHOG_HOST: "https://eu.i.posthog.com",
        NEXT_PUBLIC_POSTHOG_UI_HOST: "https://eu.posthog.com",
      },
    }));

    const deployed = await import("./posthog-config");

    expect(deployed.isDeployedBuild).toBe(true);
    expect(deployed.POSTHOG_SERVER_CONFIG.before_send).toBeUndefined();
  });
});
