import { beforeEach, describe, expect, it, vi } from "vitest";

import { FEATURE_FLAG_DEFAULTS, FEATURE_FLAGS } from "./feature-flags.ts";
import type { PostHogServerClient } from "./server.ts";
import {
  evaluateFeatureFlag,
  isFeatureFlagEnabled,
  reportException,
  tagUnreportedExceptions,
} from "./server.ts";

const client = {
  isFeatureEnabled: vi.fn(),
  getFeatureFlagResult: vi.fn(),
  captureException: vi.fn(),
  captureExceptionImmediate: vi.fn(),
  withContext: vi.fn(),
  getContext: vi.fn<PostHogServerClient["getContext"]>(),
  on: vi.fn(),
  shutdown: vi.fn(),
} satisfies PostHogServerClient;

describe("reportException", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("tags the error with its service and environment, and never makes a person", async () => {
    const error = new Error("boom");

    await reportException(client, error, {
      service: "backend",
      environment: "dev",
      distinctId: "user-1",
      properties: { route: "/api/v1/experiments/{id}" },
    });

    expect(client.captureException).toHaveBeenCalledWith(error, "user-1", {
      route: "/api/v1/experiments/{id}",
      environment: "dev",
      service: "backend",
      $process_person_profile: false,
    });
    expect(client.captureExceptionImmediate).not.toHaveBeenCalled();
  });

  it("sends before resolving when asked to, for code frozen once it responds", async () => {
    await reportException(client, new Error("boom"), {
      service: "web",
      environment: "prod",
      immediate: true,
    });

    expect(client.captureExceptionImmediate).toHaveBeenCalledWith(
      expect.any(Error),
      "web-server",
      expect.objectContaining({ service: "web", environment: "prod" }),
    );
    expect(client.captureException).not.toHaveBeenCalled();
  });

  it("counts an error against the user of the request it happened in", async () => {
    client.getContext.mockReturnValueOnce({ distinctId: "user-2" });

    await reportException(client, new Error("boom"), { service: "backend", environment: "dev" });

    expect(client.captureException).toHaveBeenCalledWith(
      expect.any(Error),
      "user-2",
      expect.any(Object),
    );
  });

  it("counts errors nobody is signed in for as one user per service", async () => {
    await reportException(client, new Error("boom"), { service: "backend", environment: "dev" });

    expect(client.captureException).toHaveBeenCalledWith(
      expect.any(Error),
      "backend-server",
      expect.any(Object),
    );
  });

  it("does nothing when PostHog is not configured", async () => {
    await expect(
      reportException(null, new Error("boom"), { service: "web", environment: "local" }),
    ).resolves.toBeUndefined();
  });

  it("acknowledges a capture only when the client accepts it", async () => {
    const onCaptured = vi.fn();
    const report = { service: "backend", environment: "dev", onCaptured } as const;
    const error = new Error("boom");
    await reportException(null, error, report);
    expect(onCaptured).not.toHaveBeenCalled();

    vi.spyOn(console, "error").mockImplementation(() => undefined);
    client.captureException.mockImplementationOnce(() => {
      throw new Error("offline");
    });
    await reportException(client, error, report);
    expect(onCaptured).not.toHaveBeenCalled();

    await reportException(client, error, report);
    expect(onCaptured).toHaveBeenCalledOnce();
  });

  it("never throws, so a PostHog outage cannot change a response", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    client.captureExceptionImmediate.mockRejectedValueOnce(new Error("offline"));

    await expect(
      reportException(client, new Error("boom"), {
        service: "web",
        environment: "prod",
        immediate: true,
      }),
    ).resolves.toBeUndefined();
    expect(logged).toHaveBeenCalled();
  });
});

describe("tagUnreportedExceptions", () => {
  const tag = tagUnreportedExceptions("backend", "dev");

  it("tags an exception posthog-node captured by itself, under the service's id and with no person", () => {
    expect(
      tag({
        event: "$exception",
        distinctId: "0199c0de-random",
        properties: { $exception_list: [] },
      }),
    ).toEqual({
      event: "$exception",
      distinctId: "backend-server",
      properties: {
        $exception_list: [],
        environment: "dev",
        service: "backend",
        $process_person_profile: false,
      },
    });
  });

  it("leaves an exception reportException already tagged, and every other event, as it is", () => {
    const reported = { event: "$exception", distinctId: "user-1", properties: { service: "web" } };
    const other = { event: "$feature_flag_called", distinctId: "user-1" };

    expect(tag(reported)).toBe(reported);
    expect(tag(other)).toBe(other);
    expect(tag(null)).toBeNull();
  });
});

describe("evaluateFeatureFlag", () => {
  it("says nothing when PostHog is not set up, where isFeatureFlagEnabled falls back to the default", async () => {
    expect(await evaluateFeatureFlag(FEATURE_FLAGS.CALIBRATION, "ana@example.com")).toBeUndefined();
    expect(await isFeatureFlagEnabled(FEATURE_FLAGS.CALIBRATION, "ana@example.com")).toBe(
      FEATURE_FLAG_DEFAULTS[FEATURE_FLAGS.CALIBRATION],
    );
  });
});
