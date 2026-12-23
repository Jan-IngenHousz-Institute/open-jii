import { faker } from "@faker-js/faker";
import { MODULE_METADATA } from "@nestjs/common/constants";
import { BaseExceptionFilter } from "@nestjs/core";
import { ORPCHttpException } from "@orpc/nest";
import { APIError } from "better-auth/api";
import { StatusCodes } from "http-status-codes";

import { contract } from "@repo/api/contract";

import { AppModule } from "./app.module";
import { ErrorReporterService } from "./common/modules/analytics/services/errors/error-reporter.service";
import { backendAuthModule, withStandardRetryAfter } from "./common/modules/auth/auth.module";
import { ImageStoreModule } from "./common/modules/image-store/image-store.module";
import { TestHarness } from "./test/test-harness";
import { ListRecentlyOpenedUseCase } from "./visits/application/use-cases/list-recently-opened/list-recently-opened";

it("imports the auth registration in AppModule", () => {
  expect(Reflect.getMetadata(MODULE_METADATA.IMPORTS, AppModule)).toContain(backendAuthModule);
});

it("loads the image store, so a missing image library stops the backend at start", () => {
  expect(Reflect.getMetadata(MODULE_METADATA.IMPORTS, AppModule)).toContain(ImageStoreModule);
});

describe("Better Auth retry responses", () => {
  it("adds Retry-After to a network limit response and preserves its body and headers", async () => {
    const source = new Response("Too many requests", {
      status: StatusCodes.TOO_MANY_REQUESTS,
      statusText: "Too Many Requests",
      headers: { "X-Retry-After": "45", "Cache-Control": "no-store" },
    });

    const response = withStandardRetryAfter(source);

    expect(response.status).toBe(StatusCodes.TOO_MANY_REQUESTS);
    expect(response.statusText).toBe("Too Many Requests");
    expect(response.headers.get("Retry-After")).toBe("45");
    expect(response.headers.get("X-Retry-After")).toBe("45");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.text()).toBe("Too many requests");
  });

  it.each<{ status: number; headers: Record<string, string> }>([
    {
      status: StatusCodes.TOO_MANY_REQUESTS,
      headers: { "Retry-After": "900", "X-Retry-After": "45" },
    },
    { status: StatusCodes.TOO_MANY_REQUESTS, headers: {} },
    { status: StatusCodes.OK, headers: { "X-Retry-After": "45" } },
  ])("returns an unchanged $status response with $headers", ({ status, headers }) => {
    const response = new Response(null, { status, headers: new Headers(Object.entries(headers)) });
    expect(withStandardRetryAfter(response)).toBe(response);
  });
});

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

  describe("an oRPC route", () => {
    let reports: ReturnType<typeof vi.spyOn>;
    let filtered: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      reports = vi
        .spyOn(testApp.module.get(ErrorReporterService), "report")
        .mockImplementation(() => undefined);
      // Nest binds the global filter's own `catch` at startup, so it is seen through `super.catch`.
      filtered = vi.spyOn(BaseExceptionFilter.prototype, "catch");
    });

    function recordVisit(resourceType: string, resourceId: string) {
      return testApp
        .post(testApp.resolveOrpcPath(contract.visits.recordVisit))
        .withAuth(userId)
        .send({ resourceType, resourceId });
    }

    function listRecentlyOpened() {
      return testApp
        .get(testApp.resolveOrpcPath(contract.visits.listRecentlyOpened))
        .withAuth(userId);
    }

    it("answers a recorded visit with an empty 204, and raises no error", async () => {
      const { experiment } = await testApp.createExperiment({ name: "Visited", userId });

      const response = await recordVisit("experiment", experiment.id).expect(
        StatusCodes.NO_CONTENT,
      );

      expect(response.text).toBe("");
      expect(reports).not.toHaveBeenCalled();
      expect(filtered).not.toHaveBeenCalled();
    });

    it("answers a delete with an empty 204, and raises no error", async () => {
      const workbook = await testApp.createWorkbook({ name: "Deleted", createdBy: userId });

      const response = await testApp
        .delete(testApp.resolveOrpcPath(contract.workbooks.deleteWorkbook, { id: workbook.id }))
        .withAuth(userId)
        .expect(StatusCodes.NO_CONTENT);

      expect(response.text).toBe("");
      expect(reports).not.toHaveBeenCalled();
      expect(filtered).not.toHaveBeenCalled();
    });

    it("answers a refusal on a no-content route with its own status and body", async () => {
      const response = await recordVisit("workbook", faker.string.uuid()).expect(
        StatusCodes.NOT_FOUND,
      );

      expect(response.headers["content-type"]).toBe("application/json; charset=utf-8");
      expect(response.body).toMatchObject({ code: "NOT_FOUND", status: StatusCodes.NOT_FOUND });
      expect(reports).not.toHaveBeenCalled();
      expect(filtered).toHaveBeenCalledExactlyOnceWith(
        expect.any(ORPCHttpException),
        expect.anything(),
      );
    });

    it("answers a route with content as before", async () => {
      const response = await listRecentlyOpened().expect(StatusCodes.OK);

      expect(response.headers["content-type"]).toBe("application/json; charset=utf-8");
      expect(response.body).toEqual({ items: [], types: [] });
      expect(reports).not.toHaveBeenCalled();
      expect(filtered).not.toHaveBeenCalled();
    });

    it("still answers and reports an unexpected error", async () => {
      vi.spyOn(testApp.module.get(ListRecentlyOpenedUseCase), "execute").mockRejectedValue(
        new TypeError("undefined is not a function"),
      );

      await listRecentlyOpened().expect(StatusCodes.INTERNAL_SERVER_ERROR, {
        statusCode: StatusCodes.INTERNAL_SERVER_ERROR,
        message: "Internal server error",
      });
      expect(reports).toHaveBeenCalledOnce();
      expect(filtered).toHaveBeenCalledOnce();
    });
  });
});
