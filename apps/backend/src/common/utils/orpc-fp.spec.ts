import { Logger } from "@nestjs/common";
import { ORPCError } from "@orpc/server";
import { StatusCodes } from "http-status-codes";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ProtocolValidationError, AppError, assertFailure, failure } from "./fp-utils";
import { errorStatus } from "./openapi-compat";
import { throwOrpcError, throwOrpcFailure } from "./orpc-fp";

// Bare `instanceof ORPCError` widens both generics to `any`; a guard keeps `code`/`data` typed.
function isOrpcError(err: unknown): err is ORPCError<string, unknown> {
  return err instanceof ORPCError;
}

// throwOrpc* never return; capture the thrown ORPCError so tests can assert on it.
function captureOrpcError(run: () => never): ORPCError<string, unknown> {
  try {
    run();
  } catch (err) {
    if (isOrpcError(err)) {
      return err;
    }
    throw err;
  }
  throw new Error("expected throwOrpc* to throw an ORPCError");
}

describe("orpc-fp", () => {
  let logger: Logger;
  let errorSpy: ReturnType<typeof vi.spyOn>;
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    logger = new Logger("test");
    errorSpy = vi.spyOn(logger, "error").mockImplementation(() => undefined);
    warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns public protocol findings in production without exposing details", () => {
    vi.stubEnv("NODE_ENV", "production");
    try {
      const issues = [{ rule: "multispeq.schema", path: "/0/pulses/1" }];
      const error = captureOrpcError(() =>
        throwOrpcError(new ProtocolValidationError(issues), logger),
      );
      expect(errorStatus(error)).toBe(400);
      expect(error.data).toEqual({ code: "BAD_REQUEST", issues });
    } finally {
      vi.unstubAllEnvs();
    }
  });
  describe("throwOrpcError", () => {
    it("maps a server error to an INTERNAL_SERVER_ERROR ORPCError and logs at error level", () => {
      const error = AppError.internal("Server error", "SERVER_ERROR", { detail: "test" });

      const thrown = captureOrpcError(() => throwOrpcError(error, logger));

      expect(thrown.code).toBe("INTERNAL_SERVER_ERROR");
      expect(errorStatus(thrown)).toBe(StatusCodes.INTERNAL_SERVER_ERROR);
      expect(thrown.message).toBe("Server error");
      expect(thrown.data).toEqual({ code: "SERVER_ERROR", details: { detail: "test" } });
      expect(errorSpy).toHaveBeenCalled();
      expect(warnSpy).not.toHaveBeenCalled();
    });

    it("keeps what it logged on the error for the report, without sending it to the client", () => {
      const error = AppError.internal("Server error", "SERVER_ERROR", { detail: "test" });

      const thrown = captureOrpcError(() =>
        throwOrpcError(error, logger, "getExperimentData", "ExperimentDataController"),
      );

      expect(thrown.cause).toEqual({
        msg: "Server error",
        errorCode: "SERVER_ERROR",
        operation: "getExperimentData",
        context: "ExperimentDataController",
        details: { detail: "test" },
      });
      expect(JSON.stringify(thrown.toJSON())).not.toContain("getExperimentData");
    });

    it("maps a client error to the matching ORPCError code and logs at warn level", () => {
      const error = AppError.badRequest("Bad request", "BAD_REQUEST", { detail: "test" });

      const thrown = captureOrpcError(() => throwOrpcError(error, logger));

      expect(thrown.code).toBe("BAD_REQUEST");
      expect(errorStatus(thrown)).toBe(StatusCodes.BAD_REQUEST);
      expect(thrown.data).toEqual({ code: "BAD_REQUEST", details: { detail: "test" } });
      expect(warnSpy).toHaveBeenCalled();
      expect(errorSpy).not.toHaveBeenCalled();
    });

    it("excludes details in production", () => {
      vi.stubEnv("NODE_ENV", "production");

      const error = AppError.badRequest("Bad request", "BAD_REQUEST", { detail: "test" });
      const thrown = captureOrpcError(() => throwOrpcError(error, logger));

      expect(thrown.data).toEqual({ code: "BAD_REQUEST" });
      expect(thrown.data).not.toHaveProperty("details");

      vi.unstubAllEnvs();
    });

    describe("a reason code the contract lists", () => {
      const serials = { deviceSerial: "A4:CF:12:AA:93:B0", reportedSerial: "a4cf12aa93b1" };

      beforeEach(() => {
        vi.stubEnv("NODE_ENV", "production");
      });

      afterEach(() => {
        vi.unstubAllEnvs();
      });

      it("sends its values in production", () => {
        const error = AppError.reason("Wrong unit", "UNIT_MISMATCH", serials);

        const thrown = captureOrpcError(() => throwOrpcError(error, logger));

        expect(errorStatus(thrown)).toBe(StatusCodes.BAD_REQUEST);
        expect(thrown.data).toEqual({ code: "UNIT_MISMATCH", details: serials });
      });

      it("strips a field its schema does not declare", () => {
        const error = AppError.badRequest("Wrong unit", "UNIT_MISMATCH", {
          ...serials,
          userId: "u-1",
        });

        const thrown = captureOrpcError(() => throwOrpcError(error, logger));

        expect(thrown.data).toEqual({ code: "UNIT_MISMATCH", details: serials });
      });

      it("sends the code alone and logs an error when its values do not parse", () => {
        const error = AppError.badRequest("Wrong unit", "UNIT_MISMATCH", {
          deviceSerial: "A4:CF:12:AA:93:B0",
        });

        const thrown = captureOrpcError(() => throwOrpcError(error, logger));

        expect(errorStatus(thrown)).toBe(StatusCodes.BAD_REQUEST);
        expect(thrown.data).toEqual({ code: "UNIT_MISMATCH" });
        expect(errorSpy).toHaveBeenCalledWith(
          expect.objectContaining({ errorCode: "UNIT_MISMATCH" }),
        );
      });
    });

    it("sends an unlisted code's details outside production", () => {
      vi.stubEnv("NODE_ENV", "development");

      const error = AppError.badRequest("Bad request", "EXPERIMENT_INVALID_STATE", { state: "x" });
      const thrown = captureOrpcError(() => throwOrpcError(error, logger));

      expect(thrown.data).toEqual({ code: "EXPERIMENT_INVALID_STATE", details: { state: "x" } });

      vi.unstubAllEnvs();
    });

    it("withholds an unlisted code's details in production", () => {
      vi.stubEnv("NODE_ENV", "production");

      const error = AppError.badRequest("Bad request", "EXPERIMENT_INVALID_STATE", { state: "x" });
      const thrown = captureOrpcError(() => throwOrpcError(error, logger));

      expect(thrown.data).toEqual({ code: "EXPERIMENT_INVALID_STATE" });

      vi.unstubAllEnvs();
    });

    it("falls back to INTERNAL_SERVER_ERROR for an unmapped 5xx status and logs at error level", () => {
      const error = new AppError("Bad gateway", "BAD_GATEWAY", 502, {
        service: "external",
      });

      const thrown = captureOrpcError(() => throwOrpcError(error, logger));

      expect(thrown.code).toBe("INTERNAL_SERVER_ERROR");
      expect(errorStatus(thrown)).toBe(502);
      expect(errorSpy).toHaveBeenCalled();
      expect(warnSpy).not.toHaveBeenCalled();
    });

    it("maps an unavailable service to SERVICE_UNAVAILABLE and logs at error level", () => {
      const thrown = captureOrpcError(() => throwOrpcError(AppError.unavailable(), logger));

      expect(thrown.code).toBe("SERVICE_UNAVAILABLE");
      expect(errorStatus(thrown)).toBe(503);
      expect(errorSpy).toHaveBeenCalled();
    });

    it("logs a sub-500 status at warn level", () => {
      const error = AppError.unauthorized("Access denied", "UNAUTHORIZED", { userId: "123" });

      captureOrpcError(() => throwOrpcError(error, logger));

      expect(warnSpy).toHaveBeenCalled();
      expect(errorSpy).not.toHaveBeenCalled();
    });

    it("omits details from data when the error carries none", () => {
      const error = AppError.notFound("Resource not found", "NOT_FOUND");

      const thrown = captureOrpcError(() => throwOrpcError(error, logger));

      expect(thrown.data).toEqual({ code: "NOT_FOUND" });
    });

    it("includes operation and context in the structured log when provided", () => {
      const error = AppError.notFound("Missing", "NOT_FOUND");

      captureOrpcError(() => throwOrpcError(error, logger, "getThing", "ThingController"));

      expect(warnSpy).toHaveBeenCalledWith(
        expect.objectContaining({ operation: "getThing", context: "ThingController" }),
      );
    });

    it("maps each AppError kind to the expected ORPCError code + status", () => {
      const cases = [
        { error: AppError.badRequest(), code: "BAD_REQUEST", status: StatusCodes.BAD_REQUEST },
        { error: AppError.unauthorized(), code: "UNAUTHORIZED", status: StatusCodes.UNAUTHORIZED },
        { error: AppError.forbidden(), code: "FORBIDDEN", status: StatusCodes.FORBIDDEN },
        { error: AppError.notFound(), code: "NOT_FOUND", status: StatusCodes.NOT_FOUND },
        { error: AppError.conflict(), code: "CONFLICT", status: StatusCodes.CONFLICT },
        {
          error: AppError.internal(),
          code: "INTERNAL_SERVER_ERROR",
          status: StatusCodes.INTERNAL_SERVER_ERROR,
        },
        { error: AppError.timeout(), code: "GATEWAY_TIMEOUT", status: StatusCodes.GATEWAY_TIMEOUT },
      ];

      for (const { error, code, status } of cases) {
        const thrown = captureOrpcError(() => throwOrpcError(error, logger));
        expect(thrown.code).toBe(code);
        expect(errorStatus(thrown)).toBe(status);
      }
    });
  });

  describe("throwOrpcFailure", () => {
    it("unwraps a Failure and throws the same mapped ORPCError", () => {
      const result = failure(AppError.forbidden("Nope", "FORBIDDEN"));
      assertFailure(result);

      const thrown = captureOrpcError(() => throwOrpcFailure(result, logger));

      expect(thrown.code).toBe("FORBIDDEN");
      expect(errorStatus(thrown)).toBe(StatusCodes.FORBIDDEN);
      expect(thrown.data).toEqual({ code: "FORBIDDEN" });
      expect(warnSpy).toHaveBeenCalled();
    });
  });
});
