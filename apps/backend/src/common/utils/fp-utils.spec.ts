import { Logger } from "@nestjs/common";
import { StatusCodes } from "http-status-codes";
import { vi } from "vitest";
import { z } from "zod";

import {
  AppError,
  Failure,
  Success,
  assertFailure,
  assertSuccess,
  defaultRepositoryErrorMapper,
  failure,
  isFailure,
  isSuccess,
  success,
  tryCatch,
  validate,
} from "./fp-utils";

describe("Functional Programming Utilities", () => {
  describe("Result Type", () => {
    describe("Success", () => {
      const successResult = success("test value");

      it("should create a Success instance with correct tag and value", () => {
        expect(successResult).toBeInstanceOf(Success);
        expect(successResult._tag).toBe("success");
        expect((successResult as Success<string>).value).toBe("test value");
      });

      it("should have correct type guards", () => {
        expect(successResult.isSuccess()).toBe(true);
        expect(successResult.isFailure()).toBe(false);
        expect(isSuccess(successResult)).toBe(true);
        expect(isFailure(successResult)).toBe(false);
      });

      it("should map values correctly", () => {
        const mapped = successResult.map((val: string) => val.toUpperCase());
        expect(mapped.isSuccess()).toBe(true);
        expect((mapped as Success<string>).value).toBe("TEST VALUE");
      });

      it("should chain operations correctly", () => {
        const chained = successResult.chain((val: string) => success(val.toUpperCase()));
        expect((chained as Success<string>).isSuccess()).toBe(true);
        expect((chained as Success<string>).value).toBe("TEST VALUE");
      });

      it("should fold with the success function", () => {
        const folded = successResult.fold(
          (val) => `Success: ${val}`,
          (_) => "Failure",
        );
        expect(folded).toBe("Success: test value");
      });

      it("should unwrap its value", () => {
        expect(successResult.unwrap()).toBe("test value");
      });
    });

    describe("Failure", () => {
      const error = new AppError("Test error", "TEST_ERROR");
      const failureResult = failure(error);

      it("should create a Failure instance with correct tag and error", () => {
        expect(failureResult).toBeInstanceOf(Failure);
        expect(failureResult._tag).toBe("failure");
        expect((failureResult as Failure<AppError>).error).toBe(error);
      });

      it("should have correct type guards", () => {
        expect(failureResult.isSuccess()).toBe(false);
        expect(failureResult.isFailure()).toBe(true);
        expect(isSuccess(failureResult)).toBe(false);
        expect(isFailure(failureResult)).toBe(true);
      });

      it("should pass through the error when mapped", () => {
        const mapped = failureResult.map((val) => String(val).toUpperCase());
        expect(mapped.isFailure()).toBe(true);
        expect((mapped as Failure<AppError>).error).toBe(error);
      });

      it("should pass through the error when chained", async () => {
        const chained = await failureResult.chain((val: string) => success(val.toUpperCase()));
        expect(chained.isFailure()).toBe(true);
        expect((chained as Failure<AppError>).error).toBe(error);
      });

      it("should fold with the failure function", () => {
        const folded = failureResult.fold(
          (_) => "Success",
          (err: AppError) => `Failure: ${err.message}`,
        );
        expect(folded).toBe("Failure: Test error");
      });

      it("should unwrap its error", () => {
        expect(failureResult.unwrap()).toBe(error);
      });
    });
  });

  describe("Assertion Helpers", () => {
    describe("assertSuccess", () => {
      it("should not throw for Success results", () => {
        const result = success("test");
        expect(() => assertSuccess(result)).not.toThrow();
      });

      it("should throw for Failure results", () => {
        const result = failure(new AppError("error", "CODE"));
        expect(() => assertSuccess(result)).toThrow();
      });
    });

    describe("assertFailure", () => {
      it("should not throw for Failure results", () => {
        const result = failure(new AppError("error", "CODE"));
        expect(() => assertFailure(result)).not.toThrow();
      });

      it("should throw for Success results", () => {
        const result = success("test");
        expect(() => assertFailure(result)).toThrow();
      });
    });
  });

  describe("AppError", () => {
    it("should create AppError with correct properties", () => {
      const error = new AppError("message", "CODE", 400, { detail: "test" });
      expect(error.message).toBe("message");
      expect(error.code).toBe("CODE");
      expect(error.statusCode).toBe(400);
      expect(error.details).toEqual({ detail: "test" });
    });

    it("should create notFound error with correct defaults", () => {
      const error = AppError.notFound();
      expect(error.message).toBe("Resource not found");
      expect(error.code).toBe("NOT_FOUND");
      expect(error.statusCode).toBe(StatusCodes.NOT_FOUND);
    });

    it("should create badRequest error with correct defaults", () => {
      const error = AppError.badRequest();
      expect(error.message).toBe("Invalid request data");
      expect(error.code).toBe("BAD_REQUEST");
      expect(error.statusCode).toBe(StatusCodes.BAD_REQUEST);
    });

    it("should create forbidden error with correct defaults", () => {
      const error = AppError.forbidden();
      expect(error.message).toBe("Access forbidden");
      expect(error.code).toBe("FORBIDDEN");
      expect(error.statusCode).toBe(StatusCodes.FORBIDDEN);
    });

    it("should create unauthorized error with correct defaults", () => {
      const error = AppError.unauthorized();
      expect(error.message).toBe("Unauthorized access");
      expect(error.code).toBe("UNAUTHORIZED");
      expect(error.statusCode).toBe(StatusCodes.UNAUTHORIZED);
    });

    it("should create internal error with correct defaults", () => {
      const error = AppError.internal();
      expect(error.message).toBe("Internal server error");
      expect(error.code).toBe("INTERNAL_ERROR");
      expect(error.statusCode).toBe(StatusCodes.INTERNAL_SERVER_ERROR);
    });

    it("should create repositoryError with correct defaults", () => {
      const error = AppError.repositoryError();
      expect(error.message).toBe("Repository operation failed");
      expect(error.code).toBe("REPOSITORY_ERROR");
      expect(error.statusCode).toBe(StatusCodes.INTERNAL_SERVER_ERROR);
    });

    it("should create validationError with correct defaults", () => {
      const error = AppError.validationError();
      expect(error.message).toBe("Validation error");
      expect(error.code).toBe("VALIDATION_ERROR");
      expect(error.statusCode).toBe(StatusCodes.BAD_REQUEST);
    });

    it("should create conflict error with correct defaults", () => {
      const error = AppError.conflict();
      expect(error.message).toBe("Resource already exists");
      expect(error.code).toBe("CONFLICT");
      expect(error.statusCode).toBe(StatusCodes.CONFLICT);
    });

    it("should create conflict error with custom message and details", () => {
      const error = AppError.conflict("Duplicate entry", "CUSTOM_CONFLICT", { field: "email" });
      expect(error.message).toBe("Duplicate entry");
      expect(error.code).toBe("CUSTOM_CONFLICT");
      expect(error.statusCode).toBe(StatusCodes.CONFLICT);
      expect(error.details).toEqual({ field: "email" });
    });

    describe("reasonRefusal", () => {
      it("carries a listed code with the values its schema declares", () => {
        const error = AppError.badRequest("Never connects", "FAMILY_NEVER_CONNECTS", {
          deviceType: "ambit",
          productName: "Ambit",
          userId: "u-1",
        });

        expect(AppError.reasonRefusal(error)).toEqual({
          code: "FAMILY_NEVER_CONNECTS",
          details: { deviceType: "ambit", productName: "Ambit" },
        });
      });

      it("is null for a listed code whose values do not parse", () => {
        const error = AppError.badRequest("Never connects", "FAMILY_NEVER_CONNECTS", {});

        expect(AppError.reasonRefusal(error)).toBeNull();
      });

      it("is null for an unlisted code", () => {
        expect(AppError.reasonRefusal(AppError.badRequest("Nope"))).toBeNull();
      });
    });
  });

  describe("tryCatch", () => {
    it("should return success result when function succeeds", async () => {
      const fn = vi.fn().mockResolvedValue("success");
      const result = await tryCatch(fn);

      expect(result.isSuccess()).toBe(true);
      expect((result as Success<string>).value).toBe("success");
    });

    it("should return failure result when function throws", async () => {
      const error = new Error("Test error");
      const fn = vi.fn().mockRejectedValue(error);
      const result = await tryCatch(fn);

      expect(result.isFailure()).toBe(true);
      expect((result as Failure<AppError>).error).toBeInstanceOf(AppError);
      expect((result as Failure<AppError>).error.message).toBe(
        "The database could not complete the request",
      );
    });

    it("should use custom error mapper when provided", async () => {
      const error = new Error("Test error");
      const fn = vi.fn().mockRejectedValue(error);
      const customMapper = vi.fn().mockReturnValue(AppError.badRequest("Custom error"));

      const result = await tryCatch(fn, customMapper);

      expect(result.isFailure()).toBe(true);
      expect(customMapper).toHaveBeenCalledWith(error);
      expect((result as Failure<AppError>).error.message).toBe("Custom error");
    });
  });

  describe("defaultRepositoryErrorMapper", () => {
    it("should return the AppError if one is passed", () => {
      const originalError = AppError.badRequest("Bad request");
      const mappedError = defaultRepositoryErrorMapper(originalError);

      expect(mappedError).toBe(originalError);
    });

    it('should map "not found" errors correctly', () => {
      const error = new Error("Entity not found");
      const mappedError = defaultRepositoryErrorMapper(error);

      expect(mappedError.statusCode).toBe(StatusCodes.NOT_FOUND);
      expect(mappedError.code).toBe("REPOSITORY_NOT_FOUND");
    });

    it('should map "no rows" errors correctly', () => {
      const error = new Error("No rows returned");
      const mappedError = defaultRepositoryErrorMapper(error);

      expect(mappedError.statusCode).toBe(StatusCodes.NOT_FOUND);
      expect(mappedError.code).toBe("REPOSITORY_NOT_FOUND");
    });

    it('should map "does not exist" errors correctly', () => {
      const error = new Error("Record does not exist");
      const mappedError = defaultRepositoryErrorMapper(error);

      expect(mappedError.statusCode).toBe(StatusCodes.NOT_FOUND);
      expect(mappedError.code).toBe("REPOSITORY_NOT_FOUND");
    });

    it('should map "duplicate" errors correctly', () => {
      const error = new Error("Duplicate entry");
      const mappedError = defaultRepositoryErrorMapper(error);

      expect(mappedError.statusCode).toBe(StatusCodes.CONFLICT);
      expect(mappedError.code).toBe("REPOSITORY_DUPLICATE");
    });

    it('should map "unique constraint" errors correctly', () => {
      const error = new Error("unique constraint violation");
      const mappedError = defaultRepositoryErrorMapper(error);

      expect(mappedError.statusCode).toBe(StatusCodes.CONFLICT);
      expect(mappedError.code).toBe("REPOSITORY_DUPLICATE");
    });

    it('should map "already exists" errors correctly', () => {
      const error = new Error("user already exists");
      const mappedError = defaultRepositoryErrorMapper(error);

      expect(mappedError.statusCode).toBe(StatusCodes.CONFLICT);
      expect(mappedError.code).toBe("REPOSITORY_DUPLICATE");
    });

    it('should map "conflict" errors correctly', () => {
      const error = new Error("conflict while creating record");
      const mappedError = defaultRepositoryErrorMapper(error);

      expect(mappedError.statusCode).toBe(StatusCodes.CONFLICT);
      expect(mappedError.code).toBe("REPOSITORY_DUPLICATE");
    });

    it('should map "foreign key" errors correctly', () => {
      const error = new Error("foreign key constraint failed");
      const mappedError = defaultRepositoryErrorMapper(error);

      expect(mappedError.statusCode).toBe(StatusCodes.BAD_REQUEST);
      expect(mappedError.code).toBe("REPOSITORY_REFERENCE");
    });

    it('should map "reference" errors correctly', () => {
      const error = new Error("reference integrity constraint violation");
      const mappedError = defaultRepositoryErrorMapper(error);

      expect(mappedError.statusCode).toBe(StatusCodes.BAD_REQUEST);
      expect(mappedError.code).toBe("REPOSITORY_REFERENCE");
    });

    it("should map unknown errors to repository errors", () => {
      const error = new Error("Unknown error");
      const mappedError = defaultRepositoryErrorMapper(error);

      expect(mappedError.statusCode).toBe(StatusCodes.INTERNAL_SERVER_ERROR);
      expect(mappedError.code).toBe("REPOSITORY_ERROR");
    });

    it("should handle non-Error objects", () => {
      const error = "String error";
      const mappedError = defaultRepositoryErrorMapper(error);

      expect(mappedError.message).toBe("The database could not complete the request");
      expect(mappedError.statusCode).toBe(StatusCodes.INTERNAL_SERVER_ERROR);
      expect(mappedError.code).toBe("REPOSITORY_ERROR");
    });

    /** Drizzle wraps the driver's error in one whose message holds the statement and its parameters. */
    function failedQuery(statement: string, params: string[], cause: Error): Error {
      return Object.assign(
        new Error(`Failed query: ${statement}\nparams: ${params.join(",")}`, { cause }),
        { query: statement, params },
      );
    }

    function driverError(message: string, code: string): Error {
      return Object.assign(new Error(message), { code });
    }

    it.each([
      ["table", 'relation "iot_devices" does not exist', "42P01"],
      ["column", 'column "thing_name" does not exist', "42703"],
      ["function", "function uuidv7() does not exist", "42883"],
    ])(
      "answers a missing %s as a server fault, logging the statement without its parameters",
      (_, databaseMessage, databaseCode) => {
        const errorSpy = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
        const statement =
          'select "id", "thing_name" from "iot_devices" where "iot_devices"."id" = $1 limit $2';
        const error = failedQuery(
          statement,
          ["5f0c6c1e-0d4b-4c43-9a51-0a1b2c3d4e5f", "1"],
          driverError(databaseMessage, databaseCode),
        );

        const mappedError = defaultRepositoryErrorMapper(error);

        expect(mappedError.statusCode).toBe(StatusCodes.INTERNAL_SERVER_ERROR);
        expect(mappedError.code).toBe("REPOSITORY_ERROR");
        expect(mappedError.message).toBe("The database could not complete the request");
        expect(errorSpy).toHaveBeenCalledTimes(1);
        expect(errorSpy).toHaveBeenCalledWith({
          msg: "Repository operation failed",
          errorCode: "REPOSITORY_ERROR",
          databaseCode,
          databaseMessage,
          statement,
        });
      },
    );

    it("classifies a failed query by the driver's error, not by words in its statement", () => {
      const errorSpy = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
      const statement =
        'insert into "organization_join_requests" ("message") values ($1) on conflict do nothing';
      const error = failedQuery(
        statement,
        ["the old organization was not found"],
        driverError("write CONNECTION_CLOSED db.internal.example:5432", "CONNECTION_CLOSED"),
      );

      const mappedError = defaultRepositoryErrorMapper(error);

      expect(mappedError.statusCode).toBe(StatusCodes.INTERNAL_SERVER_ERROR);
      expect(mappedError.code).toBe("REPOSITORY_ERROR");
      expect(mappedError.message).toBe("The database could not complete the request");
      expect(errorSpy).toHaveBeenCalledWith({
        msg: "Repository operation failed",
        errorCode: "REPOSITORY_ERROR",
        databaseCode: "CONNECTION_CLOSED",
        databaseMessage: "write CONNECTION_CLOSED db.internal.example:5432",
        statement,
      });
    });

    it("classifies a unique violation by its code, and does not warn of a failure its caller may handle", () => {
      const warnSpy = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
      const errorSpy = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
      const error = failedQuery(
        'insert into "users" ("email") values ($1)',
        ["someone@example.org"],
        driverError("violates constraint", "23505"),
      );

      const mappedError = defaultRepositoryErrorMapper(error);

      expect(mappedError.statusCode).toBe(StatusCodes.CONFLICT);
      expect(mappedError.code).toBe("REPOSITORY_DUPLICATE");
      expect(mappedError.message).toBe("The record already exists");
      expect(warnSpy).not.toHaveBeenCalled();
      expect(errorSpy).not.toHaveBeenCalled();
    });

    it("classifies a foreign key violation by the driver's error", () => {
      const error = failedQuery(
        'delete from "calibration_definitions" where "id" = $1',
        ["2b1e8f0a-6f0e-4c39-8d0e-1f2a3b4c5d6e"],
        driverError(
          'update or delete on table "calibration_definitions" violates foreign key constraint "calibration_runs_definition_id_fk" on table "calibration_runs"',
          "23503",
        ),
      );

      const mappedError = defaultRepositoryErrorMapper(error);

      expect(mappedError.statusCode).toBe(StatusCodes.BAD_REQUEST);
      expect(mappedError.code).toBe("REPOSITORY_REFERENCE");
      expect(mappedError.message).toBe(
        "The record is linked to one that is missing or still in use",
      );
    });

    it.each([
      [
        "42P10",
        "there is no unique or exclusion constraint matching the ON CONFLICT specification",
      ],
      ["21000", "ON CONFLICT DO UPDATE command cannot affect row a second time"],
      ["42702", 'column reference "user_id" is ambiguous'],
      ["42P01", 'relation "notification_preferences" does not exist'],
      ["42501", "permission denied for table notification_preferences"],
    ])("answers %s as a server fault, whatever words its message holds", (code, message) => {
      vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
      const error = failedQuery(
        'insert into "notification_preferences" ("user_id", "category", "channel", "enabled") values ($1, $2, $3, $4) on conflict ("user_id", "category", "channel") do update set "enabled" = $5',
        ["2b1e8f0a-6f0e-4c39-8d0e-1f2a3b4c5d6e", "experiment_activity", "email", "false", "false"],
        driverError(message, code),
      );

      const mappedError = defaultRepositoryErrorMapper(error);

      expect(mappedError.statusCode).toBe(StatusCodes.INTERNAL_SERVER_ERROR);
      expect(mappedError.code).toBe("REPOSITORY_ERROR");
    });

    it.each([
      [
        "23503",
        "Einfügen oder Aktualisieren in Tabelle »experiment_members« verletzt Fremdschlüssel-Constraint »experiment_members_user_id_users_id_fk«",
      ],
      [
        "23001",
        "Aktualisieren oder Löschen in Tabelle »calibration_definitions« verletzt RESTRICT-Einstellung von Fremdschlüssel-Constraint »calibration_runs_definition_id_fk«",
      ],
    ])("answers %s as a broken link by its code alone", (code, message) => {
      const error = failedQuery(
        'insert into "experiment_members" ("experiment_id", "user_id") values ($1, $2)',
        ["5f0c6c1e-0d4b-4c43-9a51-0a1b2c3d4e5f", "2b1e8f0a-6f0e-4c39-8d0e-1f2a3b4c5d6e"],
        driverError(message, code),
      );

      const mappedError = defaultRepositoryErrorMapper(error);

      expect(mappedError.statusCode).toBe(StatusCodes.BAD_REQUEST);
      expect(mappedError.code).toBe("REPOSITORY_REFERENCE");
    });

    it("classifies by the error's own message when its cause is not an error", () => {
      const notFound = new Error("Experiment not found", { cause: { id: "experiment-1" } });
      const duplicate = new Error("insert failed", { cause: { code: "23505" } });

      expect(defaultRepositoryErrorMapper(notFound).code).toBe("REPOSITORY_NOT_FOUND");
      expect(defaultRepositoryErrorMapper(duplicate).code).toBe("REPOSITORY_DUPLICATE");
    });
  });

  describe("validate", () => {
    const schema = z.object({
      name: z.string().min(3),
      age: z.number().min(18),
    });

    it("should return success for valid data", () => {
      const data = { name: "John", age: 25 };
      const result = validate(schema, data);

      expect(result.isSuccess()).toBe(true);
      expect((result as Success<{ name: string; age: number }>).value).toEqual(data);
    });

    it("should return failure for invalid data", () => {
      const data = { name: "Jo", age: 16 };
      const result = validate(schema, data);

      expect(result.isFailure()).toBe(true);
      expect((result as Failure<AppError>).error.code).toBe("VALIDATION_ERROR");
      expect((result as Failure<AppError>).error.statusCode).toBe(StatusCodes.BAD_REQUEST);
    });

    it("should include validation details in the error", () => {
      const data = { name: "Jo", age: 16 };
      const result = validate(schema, data);

      expect(result.isFailure()).toBe(true);
      const error = (result as Failure<AppError>).error;
      expect(error.details).toBeDefined();
      // The details should contain information about both failed fields
      expect(error.details).toHaveProperty("name");
      expect(error.details).toHaveProperty("age");
    });

    it("should handle non-Zod errors", () => {
      // Create a malicious schema that throws a non-Zod error
      const badSchema = {
        parse: () => {
          throw new Error("Non-Zod error");
        },
      } as unknown as z.ZodType<Record<string, unknown>>;

      const result = validate(badSchema, {});

      expect(result.isFailure()).toBe(true);
      expect((result as Failure<AppError>).error.message).toBe("Invalid input");
      expect((result as Failure<AppError>).error.code).toBe("BAD_REQUEST");
    });
  });
});
