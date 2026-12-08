import { APIError } from "better-auth/api";
import { StatusCodes } from "http-status-codes";

import { contract } from "@repo/api/contract";

import { ErrorReporterService } from "./common/modules/analytics/services/errors/error-reporter.service";
import { TestHarness } from "./test/test-harness";

describe("AppModule", () => {
  const testApp = TestHarness.App;
  let userId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({});
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  // A session read spends a unit of an API key's rate limit, so a second one halves the limit.
  it("reads the session once for a request", async () => {
    const reads = testApp.sessionLookup.mock.calls.length;

    await testApp
      .get(testApp.resolveOrpcPath(contract.search.globalSearch))
      .withAuth(userId)
      .query({ query: "wheat" })
      .expect(StatusCodes.OK);

    expect(testApp.sessionLookup.mock.calls.length - reads).toBe(1);
  });

  it("still refuses a request with no session", async () => {
    await testApp
      .get(testApp.resolveOrpcPath(contract.search.globalSearch))
      .withoutAuth()
      .query({ query: "wheat" })
      .expect(StatusCodes.UNAUTHORIZED);
  });

  describe("when the session read throws", () => {
    let reports: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      reports = vi
        .spyOn(testApp.module.get(ErrorReporterService), "report")
        .mockImplementation(() => undefined);
    });

    function searchWithApiKey() {
      return testApp
        .get(testApp.resolveOrpcPath(contract.search.globalSearch))
        .set("x-api-key", "jii_made-up")
        .query({ query: "wheat" });
    }

    it("answers an API key the auth library refuses with its status, and does not report it", async () => {
      testApp.sessionLookup.mockRejectedValue(
        new APIError("FORBIDDEN", { message: "Invalid API key.", code: "INVALID_API_KEY" }),
      );

      await searchWithApiKey().expect(StatusCodes.FORBIDDEN, {
        statusCode: StatusCodes.FORBIDDEN,
        message: "Invalid API key.",
      });
      expect(reports).not.toHaveBeenCalled();
    });

    it("answers a rate-limited API key with 429, and does not report it", async () => {
      testApp.sessionLookup.mockRejectedValue(
        new APIError("TOO_MANY_REQUESTS", {
          message: "Rate limit exceeded.",
          code: "RATE_LIMITED",
          details: { tryAgainIn: 1000 },
        }),
      );

      await searchWithApiKey().expect(StatusCodes.TOO_MANY_REQUESTS, {
        statusCode: StatusCodes.TOO_MANY_REQUESTS,
        message: "Rate limit exceeded.",
      });
      expect(reports).not.toHaveBeenCalled();
    });

    it("answers an auth library failure as an unexpected error, and reports it", async () => {
      testApp.sessionLookup.mockRejectedValue(
        new APIError("INTERNAL_SERVER_ERROR", { message: "connect ECONNREFUSED 10.0.0.1:5432" }),
      );

      await searchWithApiKey().expect(StatusCodes.INTERNAL_SERVER_ERROR, {
        statusCode: StatusCodes.INTERNAL_SERVER_ERROR,
        message: "Internal server error",
      });
      expect(reports).toHaveBeenCalledOnce();
    });
  });
});
