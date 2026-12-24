import { ORPCError } from "@orpc/server";

import { FEATURE_FLAGS } from "@repo/analytics";

import { errorStatus } from "../../../common/utils/openapi-compat";
import { TestHarness } from "../../../test/test-harness";
import { ANALYTICS_PORT } from "../../core/ports/analytics.port";
import type { AnalyticsPort } from "../../core/ports/analytics.port";
import { CalibrationFlagService } from "./calibration-flag.service";

describe("CalibrationFlagService", () => {
  const testApp = TestHarness.App;
  const user = { id: "u1", email: "ada@example.com" };
  let service: CalibrationFlagService;
  let analyticsPort: AnalyticsPort;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    service = testApp.module.get(CalibrationFlagService);
    analyticsPort = testApp.module.get(ANALYTICS_PORT);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("lets the call through while calibration is on for the user", async () => {
    const flag = vi.spyOn(analyticsPort, "isFeatureFlagEnabled").mockResolvedValue(true);

    await expect(service.requireEnabled(user, "markIotDeviceBenchReference")).resolves.toBe(
      undefined,
    );
    expect(flag).toHaveBeenCalledWith(FEATURE_FLAGS.CALIBRATION, user);
  });

  it("refuses the call as forbidden while calibration is off", async () => {
    vi.spyOn(analyticsPort, "isFeatureFlagEnabled").mockResolvedValue(false);

    const refusal = await service.requireEnabled(user, "markIotDeviceBenchReference").then(
      () => null,
      (error: unknown) => error,
    );

    expect(refusal).toBeInstanceOf(ORPCError);
    expect(refusal instanceof ORPCError && errorStatus(refusal)).toBe(403);
  });
});
