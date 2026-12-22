import { createMyOrganization, createSession } from "@/test/factories";
import { PostHog } from "posthog-node";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { auth } from "~/app/actions/auth";

import { FEATURE_FLAGS, FEATURE_FLAG_DEFAULTS } from "@repo/analytics";
import { authClient } from "@repo/auth/client";

import {
  isFeatureFlagEnabled,
  isFeatureFlagEnabledForSession,
  isFeatureFlagEnabledForRequest,
  reportServerError,
  shutdownPostHog,
} from "./posthog-server";

// Mock the env module
vi.mock("~/env", () => ({
  env: {
    NEXT_PUBLIC_POSTHOG_KEY: "phc_test_key_123",
    NEXT_PUBLIC_POSTHOG_HOST: "https://eu.i.posthog.com",
    NEXT_PUBLIC_ENVIRONMENT: "dev",
  },
}));

// Mock posthog-node - create mock instance outside so it's consistent
const mockPostHogInstance = {
  isFeatureEnabled: vi.fn(),
  captureExceptionImmediate: vi.fn(),
  getContext: vi.fn(),
  shutdown: vi.fn(),
};

vi.mock("posthog-node", () => ({
  PostHog: vi.fn(function () {
    return mockPostHogInstance;
  }),
}));

const listMyOrganizations = vi.hoisted(() => vi.fn());

const cookieClient = vi.hoisted(() => vi.fn());

vi.mock("./server-orpc", () => ({
  createServerOrpcClient: vi.fn(() => ({ organizations: { listMyOrganizations } })),
  createOrpcClientWithCookie: cookieClient,
}));

describe("posthog-server", () => {
  beforeEach(async () => {
    // Reset the singleton by shutting down first
    await shutdownPostHog();

    // Clear all mock calls
    vi.clearAllMocks();
  });

  describe("isFeatureFlagEnabled", () => {
    it("should return true when feature flag is enabled", async () => {
      mockPostHogInstance.isFeatureEnabled.mockResolvedValue(true);

      const result = await isFeatureFlagEnabled(FEATURE_FLAGS.MULTI_LANGUAGE);

      expect(result).toBe(true);
      expect(mockPostHogInstance.isFeatureEnabled).toHaveBeenCalledWith(
        FEATURE_FLAGS.MULTI_LANGUAGE,
        "anonymous",
        { personProperties: undefined, sendFeatureFlagEvents: false },
      );
    });

    it("should return false when feature flag is disabled", async () => {
      mockPostHogInstance.isFeatureEnabled.mockResolvedValue(false);

      const result = await isFeatureFlagEnabled(FEATURE_FLAGS.MULTI_LANGUAGE);

      expect(result).toBe(false);
    });

    it("should use custom distinctId when provided", async () => {
      mockPostHogInstance.isFeatureEnabled.mockResolvedValue(true);

      await isFeatureFlagEnabled(FEATURE_FLAGS.MULTI_LANGUAGE, "user123");

      expect(mockPostHogInstance.isFeatureEnabled).toHaveBeenCalledWith(
        FEATURE_FLAGS.MULTI_LANGUAGE,
        "user123",
        { personProperties: undefined, sendFeatureFlagEvents: false },
      );
    });

    it("should return default value when PostHog returns undefined", async () => {
      mockPostHogInstance.isFeatureEnabled.mockResolvedValue(undefined);

      const result = await isFeatureFlagEnabled(FEATURE_FLAGS.MULTI_LANGUAGE);

      expect(result).toBe(FEATURE_FLAG_DEFAULTS[FEATURE_FLAGS.MULTI_LANGUAGE]);
    });

    it("should return default value when PostHog returns null", async () => {
      mockPostHogInstance.isFeatureEnabled.mockResolvedValue(null);

      const result = await isFeatureFlagEnabled(FEATURE_FLAGS.MULTI_LANGUAGE);

      expect(result).toBe(FEATURE_FLAG_DEFAULTS[FEATURE_FLAGS.MULTI_LANGUAGE]);
    });

    it("should return default value when PostHog key is not configured", async () => {
      // Reset modules and mock env with no key
      vi.resetModules();
      vi.doMock("~/env", () => ({
        env: {
          NEXT_PUBLIC_POSTHOG_KEY: undefined,
          NEXT_PUBLIC_POSTHOG_HOST: "https://eu.i.posthog.com",
        },
      }));

      const { isFeatureFlagEnabled: isFeatureFlagEnabledNoKey } = await import("./posthog-server");
      const result = await isFeatureFlagEnabledNoKey(FEATURE_FLAGS.MULTI_LANGUAGE);

      expect(result).toBe(FEATURE_FLAG_DEFAULTS[FEATURE_FLAGS.MULTI_LANGUAGE]);
      expect(mockPostHogInstance.isFeatureEnabled).not.toHaveBeenCalled();

      // Clean up
      vi.doUnmock("~/env");
      vi.resetModules();
    });

    it("should return default value when PostHog key is a placeholder", async () => {
      // Reset modules and mock env with placeholder key
      vi.resetModules();
      vi.doMock("~/env", () => ({
        env: {
          NEXT_PUBLIC_POSTHOG_KEY: "phc_0000",
          NEXT_PUBLIC_POSTHOG_HOST: "https://eu.i.posthog.com",
        },
      }));

      const { isFeatureFlagEnabled: isFeatureFlagEnabledPlaceholder } = await import(
        "./posthog-server"
      );
      const result = await isFeatureFlagEnabledPlaceholder(FEATURE_FLAGS.MULTI_LANGUAGE);

      expect(result).toBe(FEATURE_FLAG_DEFAULTS[FEATURE_FLAGS.MULTI_LANGUAGE]);
      expect(mockPostHogInstance.isFeatureEnabled).not.toHaveBeenCalled();

      // Clean up
      vi.doUnmock("~/env");
      vi.resetModules();
    });
    it("should return default value and log error when PostHog throws", async () => {
      const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
      const error = new Error("PostHog API error");
      mockPostHogInstance.isFeatureEnabled.mockRejectedValue(error);

      const result = await isFeatureFlagEnabled(FEATURE_FLAGS.MULTI_LANGUAGE);

      expect(result).toBe(FEATURE_FLAG_DEFAULTS[FEATURE_FLAGS.MULTI_LANGUAGE]);
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        `[PostHog] Error checking feature flag ${FEATURE_FLAGS.MULTI_LANGUAGE}:`,
        error,
      );

      consoleErrorSpy.mockRestore();
    });

    it("should reuse singleton PostHog instance across multiple calls", async () => {
      mockPostHogInstance.isFeatureEnabled.mockResolvedValue(true);

      await isFeatureFlagEnabled(FEATURE_FLAGS.MULTI_LANGUAGE);
      await isFeatureFlagEnabled(FEATURE_FLAGS.MULTI_LANGUAGE);
      await isFeatureFlagEnabled(FEATURE_FLAGS.MULTI_LANGUAGE);

      // PostHog constructor should only be called once (singleton)
      expect(PostHog).toHaveBeenCalledTimes(1);
      // But isFeatureEnabled should be called three times
      expect(mockPostHogInstance.isFeatureEnabled).toHaveBeenCalledTimes(3);
    });
  });

  describe("shutdownPostHog", () => {
    it("should shutdown PostHog client when it exists", async () => {
      mockPostHogInstance.isFeatureEnabled.mockResolvedValue(true);

      // Create the client by calling isFeatureFlagEnabled
      await isFeatureFlagEnabled(FEATURE_FLAGS.MULTI_LANGUAGE);

      // Now shutdown
      await shutdownPostHog();

      expect(mockPostHogInstance.shutdown).toHaveBeenCalledTimes(1);
    });

    it("should handle shutdown when client does not exist", async () => {
      // Don't create a client, just shutdown
      await shutdownPostHog();

      // Should not throw and shutdown should not be called
      expect(mockPostHogInstance.shutdown).not.toHaveBeenCalled();
    });

    it("should allow creating new client after shutdown", async () => {
      mockPostHogInstance.isFeatureEnabled.mockResolvedValue(true);

      // Create and use client
      await isFeatureFlagEnabled(FEATURE_FLAGS.MULTI_LANGUAGE);
      expect(PostHog).toHaveBeenCalledTimes(1);

      // Shutdown
      await shutdownPostHog();

      // Use again - should create new instance
      await isFeatureFlagEnabled(FEATURE_FLAGS.MULTI_LANGUAGE);
      expect(PostHog).toHaveBeenCalledTimes(2);
    });
  });

  describe("reportServerError", () => {
    it("sends the error before resolving, tagged with the environment and no person", async () => {
      const error = new Error("render failed");

      await reportServerError(error, { route: "/[locale]/platform" });

      expect(mockPostHogInstance.captureExceptionImmediate).toHaveBeenCalledWith(
        error,
        "web-server",
        {
          route: "/[locale]/platform",
          environment: "dev",
          service: "web",
          $process_person_profile: false,
        },
      );
    });

    it("never throws, so reporting cannot fail the request it describes", async () => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      mockPostHogInstance.captureExceptionImmediate.mockRejectedValueOnce(new Error("offline"));

      await expect(reportServerError(new Error("boom"), {})).resolves.toBeUndefined();
    });

    it("reports a repeating failure once a minute, and a different one at once", async () => {
      vi.useFakeTimers();
      try {
        await reportServerError(new Error("CMS unreachable"), {});
        await reportServerError(new Error("CMS unreachable"), {});
        await reportServerError(new Error("session lookup failed"), {});
        expect(mockPostHogInstance.captureExceptionImmediate).toHaveBeenCalledTimes(2);

        vi.advanceTimersByTime(60_000);
        await reportServerError(new Error("CMS unreachable"), {});
        expect(mockPostHogInstance.captureExceptionImmediate).toHaveBeenCalledTimes(3);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("isFeatureFlagEnabledForRequest", () => {
    const requestHeaders = new Headers({ cookie: "session=abc" });

    beforeEach(() => {
      cookieClient.mockReturnValue({ organizations: { listMyOrganizations } });
    });

    afterEach(() => {
      vi.mocked(authClient.getSession).mockResolvedValue({ data: null, error: null });
      listMyOrganizations.mockReset();
    });

    it("should evaluate a signed-out visitor anonymously", async () => {
      mockPostHogInstance.isFeatureEnabled.mockResolvedValue(false);

      await isFeatureFlagEnabledForRequest(FEATURE_FLAGS.MULTI_LANGUAGE, requestHeaders);

      expect(mockPostHogInstance.isFeatureEnabled).toHaveBeenCalledWith(
        FEATURE_FLAGS.MULTI_LANGUAGE,
        "anonymous",
        { personProperties: undefined, sendFeatureFlagEvents: false },
      );
      expect(listMyOrganizations).not.toHaveBeenCalled();
    });

    it("should read the session and memberships from the request's own cookie", async () => {
      vi.mocked(authClient.getSession).mockResolvedValue({
        data: createSession({ user: { id: "user-ana", email: "ana@example.com" } }),
        error: null,
      });
      listMyOrganizations.mockResolvedValue([
        createMyOrganization({ id: "org-qa" }),
        createMyOrganization({ id: "org-lab" }),
      ]);
      mockPostHogInstance.isFeatureEnabled.mockResolvedValue(true);

      const result = await isFeatureFlagEnabledForRequest(
        FEATURE_FLAGS.MULTI_LANGUAGE,
        requestHeaders,
      );

      expect(result).toBe(true);
      expect(authClient.getSession).toHaveBeenCalledWith({
        fetchOptions: { headers: requestHeaders },
      });
      expect(cookieClient).toHaveBeenCalledWith("session=abc");
      expect(auth).not.toHaveBeenCalled();
      expect(mockPostHogInstance.isFeatureEnabled).toHaveBeenCalledWith(
        FEATURE_FLAGS.MULTI_LANGUAGE,
        "ana@example.com",
        {
          personProperties: {
            email: "ana@example.com",
            organization_ids: "org-qa,org-lab",
            environment: "dev",
          },
          sendFeatureFlagEvents: false,
        },
      );
    });

    it("should treat a session it cannot read as signed out", async () => {
      vi.mocked(authClient.getSession).mockRejectedValue(new Error("backend unavailable"));
      const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
      mockPostHogInstance.isFeatureEnabled.mockResolvedValue(false);

      await isFeatureFlagEnabledForRequest(FEATURE_FLAGS.MULTI_LANGUAGE, requestHeaders);

      consoleErrorSpy.mockRestore();
      expect(mockPostHogInstance.isFeatureEnabled).toHaveBeenCalledWith(
        FEATURE_FLAGS.MULTI_LANGUAGE,
        "anonymous",
        { personProperties: undefined, sendFeatureFlagEvents: false },
      );
    });
  });

  describe("isFeatureFlagEnabledForSession", () => {
    afterEach(() => {
      listMyOrganizations.mockReset();
    });

    it("should evaluate the given session without reading it again", async () => {
      listMyOrganizations.mockResolvedValue([createMyOrganization({ id: "org-qa" })]);
      mockPostHogInstance.isFeatureEnabled.mockResolvedValue(true);

      const result = await isFeatureFlagEnabledForSession(
        FEATURE_FLAGS.CALIBRATION,
        createSession({ user: { id: "user-ana", email: "ana@example.com" } }),
      );

      expect(result).toBe(true);
      expect(auth).not.toHaveBeenCalled();
      expect(mockPostHogInstance.isFeatureEnabled).toHaveBeenCalledWith(
        FEATURE_FLAGS.CALIBRATION,
        "ana@example.com",
        {
          personProperties: {
            email: "ana@example.com",
            organization_ids: "org-qa",
            environment: "dev",
          },
          sendFeatureFlagEvents: false,
        },
      );
    });

    it("reuses a person's answer for a minute, then asks again", async () => {
      vi.useFakeTimers();
      listMyOrganizations.mockResolvedValue([createMyOrganization({ id: "org-qa" })]);
      mockPostHogInstance.isFeatureEnabled.mockResolvedValue(true);
      const ana = createSession({ user: { id: "user-ana", email: "ana@example.com" } });

      await isFeatureFlagEnabledForSession(FEATURE_FLAGS.CALIBRATION, ana);
      const again = await isFeatureFlagEnabledForSession(FEATURE_FLAGS.CALIBRATION, ana);

      expect(again).toBe(true);
      expect(mockPostHogInstance.isFeatureEnabled).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(60_000);
      await isFeatureFlagEnabledForSession(FEATURE_FLAGS.CALIBRATION, ana);

      expect(mockPostHogInstance.isFeatureEnabled).toHaveBeenCalledTimes(2);
      vi.useRealTimers();
    });

    it("does not keep an answer made while the memberships failed to load", async () => {
      const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
      listMyOrganizations
        .mockRejectedValueOnce(new Error("backend unavailable"))
        .mockResolvedValueOnce([createMyOrganization({ id: "org-qa" })]);
      mockPostHogInstance.isFeatureEnabled.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
      const ana = createSession({ user: { id: "user-ana", email: "ana@example.com" } });

      const duringOutage = await isFeatureFlagEnabledForSession(FEATURE_FLAGS.CALIBRATION, ana);
      const afterOutage = await isFeatureFlagEnabledForSession(FEATURE_FLAGS.CALIBRATION, ana);

      consoleErrorSpy.mockRestore();
      expect(duringOutage).toBe(false);
      expect(afterOutage).toBe(true);
    });

    it("does not keep the default it fell back to when PostHog failed", async () => {
      const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
      listMyOrganizations.mockResolvedValue([]);
      mockPostHogInstance.isFeatureEnabled
        .mockRejectedValueOnce(new Error("posthog unavailable"))
        .mockResolvedValueOnce(true);
      const ana = createSession({ user: { id: "user-ana", email: "ana@example.com" } });

      const duringOutage = await isFeatureFlagEnabledForSession(FEATURE_FLAGS.CALIBRATION, ana);
      const afterOutage = await isFeatureFlagEnabledForSession(FEATURE_FLAGS.CALIBRATION, ana);

      consoleErrorSpy.mockRestore();
      expect(duringOutage).toBe(FEATURE_FLAG_DEFAULTS[FEATURE_FLAGS.CALIBRATION]);
      expect(afterOutage).toBe(true);
    });

    it("keeps each person's answer apart", async () => {
      listMyOrganizations.mockResolvedValue([]);
      mockPostHogInstance.isFeatureEnabled.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

      const forAna = await isFeatureFlagEnabledForSession(
        FEATURE_FLAGS.CALIBRATION,
        createSession({ user: { id: "user-ana", email: "ana@example.com" } }),
      );
      const forBo = await isFeatureFlagEnabledForSession(
        FEATURE_FLAGS.CALIBRATION,
        createSession({ user: { id: "user-bo", email: "bo@example.com" } }),
      );

      expect(forAna).toBe(true);
      expect(forBo).toBe(false);
    });
  });

  describe("PostHog client initialization", () => {
    it("should initialize PostHog with correct config", async () => {
      mockPostHogInstance.isFeatureEnabled.mockResolvedValue(true);

      await isFeatureFlagEnabled(FEATURE_FLAGS.MULTI_LANGUAGE);

      expect(PostHog).toHaveBeenCalledWith("phc_test_key_123", {
        host: "https://eu.i.posthog.com",
        flushAt: 20,
        flushInterval: 10000,
        enableExceptionAutocapture: false,
      });
    });
  });
});
