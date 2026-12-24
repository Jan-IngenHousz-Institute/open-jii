import { Logger } from "@nestjs/common";
import { isAxiosError } from "axios";
import { StatusCodes } from "http-status-codes";
import { z } from "zod";

import type { MissingWorkbookSource } from "@repo/api/domains/workbook/workbook-version.schema";
import { REASON_CODES, isReasonCode } from "@repo/api/shared/errors";
import type { ReasonCode, ReasonCodeDetails, ReasonRefusal } from "@repo/api/shared/errors";
import { staleSourceError } from "@repo/api/shared/revision";

/**
 * Result type that represents either a success or failure
 */
export type Result<T, E = AppError> = Success<T> | Failure<E>;

/**
 * Type guard to check if a Result is a Failure
 */
export function isFailure<T, E>(result: Result<T, E>): result is Failure<E> {
  return result._tag === "failure";
}

/**
 * Type guard to check if a Result is a Success
 */
export function isSuccess<T, E>(result: Result<T, E>): result is Success<T> {
  return result._tag === "success";
}

/**
 * Assertion function to use in tests - throws if the result is not a Failure
 * This allows direct access to error properties in tests without type issues
 */
export function assertFailure<T, E>(result: Result<T, E>): asserts result is Failure<E> {
  if (!isFailure(result)) {
    throw new Error(
      `Expected result to be a failure, but got success with value: ${JSON.stringify(
        result.value,
      )}`,
    );
  }
}

/**
 * Assertion function to use in tests - throws if the result is not a Success
 * This allows direct access to value property in tests without type issues
 */
export function assertSuccess<T, E>(result: Result<T, E>): asserts result is Success<T> {
  if (!isSuccess(result)) {
    throw new Error(
      `Expected result to be a success, but got failure with error: ${JSON.stringify(
        result.error,
      )}`,
    );
  }
}

/** The Postgres SQLSTATEs a caller may handle; any other is a server fault. */
const FAILURE_BY_SQLSTATE = new Map<string, keyof typeof REPOSITORY_FAILURES>([
  // unique_violation
  ["23505", "REPOSITORY_DUPLICATE"],
  // foreign_key_violation
  ["23503", "REPOSITORY_REFERENCE"],
  // restrict_violation
  ["23001", "REPOSITORY_REFERENCE"],
]);

enum CauseMessageCheck {
  NOT_FOUND = "not found",
  NO_ROWS = "no rows",
  DOES_NOT_EXIST = "does not exist",
  DUPLICATE = "duplicate",
  UNIQUE_CONSTRAINT = "unique constraint",
  ALREADY_EXISTS = "already exists",
  CONFLICT = "conflict",
  FOREIGN_KEY = "foreign key",
  REFERENCE = "reference",
}

function codeOf(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error
    ? String(error.code)
    : undefined;
}

function databaseCodeOf(error: unknown): string | undefined {
  return codeOf(error instanceof Error ? error.cause : undefined) ?? codeOf(error);
}

/** Drizzle wraps the driver's error as the cause of one whose message is the statement. */
function databaseMessageOf(error: unknown): string {
  const databaseError =
    error instanceof Error && error.cause instanceof Error ? error.cause : error;
  return databaseError instanceof Error ? databaseError.message : String(databaseError);
}

/** Drizzle keeps the statement apart from its parameters, which carry what people wrote. */
function statementOf(error: unknown): string | undefined {
  return typeof error === "object" &&
    error !== null &&
    "query" in error &&
    typeof error.query === "string"
    ? error.query
    : undefined;
}

function repositoryFailureCode(error: unknown): keyof typeof REPOSITORY_FAILURES {
  const code = databaseCodeOf(error);

  // A Postgres message names tables and quotes statements, so words in it say nothing; its SQLSTATE
  // does. The driver's own codes, such as CONNECT_TIMEOUT, are no SQLSTATE.
  const isPostgresError = code !== undefined && /^[0-9A-Z]{5}$/.test(code);
  if (isPostgresError) {
    return FAILURE_BY_SQLSTATE.get(code) ?? "REPOSITORY_ERROR";
  }

  const message = databaseMessageOf(error).toLowerCase();
  if (
    message.includes(CauseMessageCheck.NOT_FOUND) ||
    message.includes(CauseMessageCheck.NO_ROWS) ||
    message.includes(CauseMessageCheck.DOES_NOT_EXIST)
  ) {
    return "REPOSITORY_NOT_FOUND";
  }

  if (
    message.includes(CauseMessageCheck.DUPLICATE) ||
    message.includes(CauseMessageCheck.UNIQUE_CONSTRAINT) ||
    message.includes(CauseMessageCheck.ALREADY_EXISTS) ||
    message.includes(CauseMessageCheck.CONFLICT)
  ) {
    return "REPOSITORY_DUPLICATE";
  }

  if (
    message.includes(CauseMessageCheck.FOREIGN_KEY) ||
    message.includes(CauseMessageCheck.REFERENCE)
  ) {
    return "REPOSITORY_REFERENCE";
  }

  return "REPOSITORY_ERROR";
}

/**
 * Success case of Result
 */
export class Success<T> {
  readonly _tag = "success";
  constructor(readonly value: T) {}

  isSuccess(): this is Success<T> {
    return true;
  }

  isFailure(): this is Failure<never> {
    return false;
  }

  // Map and chain for monadic operations
  map<U>(fn: (value: T) => U): Result<U> {
    return success(fn(this.value));
  }

  chain<U, E = AppError>(
    fn: (value: T) => Result<U, E> | Promise<Result<U, E>>,
  ): Result<U, E> | Promise<Result<U, E>> {
    return fn(this.value);
  }

  // Fold to handle both success and failure cases
  fold<U>(onSuccess: (value: T) => U, _onFailure: (error: never) => U): U {
    return onSuccess(this.value);
  }

  // Unwrap value (use with caution)
  unwrap(): T {
    return this.value;
  }
}

/**
 * Failure case of Result
 */
export class Failure<E> {
  readonly _tag = "failure";
  constructor(readonly error: E) {}

  isSuccess(): this is Success<never> {
    return false;
  }

  isFailure(): this is Failure<E> {
    return true;
  }

  // Map and chain for monadic operations
  map<U>(_fn: (value: never) => U): Result<U, E> {
    return this;
  }

  chain<U, F = E>(
    _fn: (value: never) => Result<U, F> | Promise<Result<U, F>>,
  ): Result<U, E> | Promise<Result<U, E>> {
    return this;
  }

  // Fold to handle both success and failure cases
  fold<U>(_onSuccess: (value: never) => U, onFailure: (error: E) => U): U {
    return onFailure(this.error);
  }

  // Unwrap error (use with caution)
  unwrap(): E {
    return this.error;
  }
}

/**
 * Helper functions to create Result instances
 */
export const success = <T, _>(value: T): Result<T> => new Success(value);

export const failure = <E extends AppError>(error: E): Result<never, E> => new Failure(error);

/**
 * Base application error type
 */
export class AppError extends Error {
  constructor(
    readonly message: string,
    readonly code: string,
    readonly statusCode: number = StatusCodes.INTERNAL_SERVER_ERROR,
    readonly details?: unknown,
  ) {
    super();
  }

  static notFound(message = "Resource not found", code = "NOT_FOUND", details?: unknown): AppError {
    return new AppError(message, code, StatusCodes.NOT_FOUND, details);
  }

  static badRequest(
    message = "Invalid request data",
    code = "BAD_REQUEST",
    details?: unknown,
  ): AppError {
    return new AppError(message, code, StatusCodes.BAD_REQUEST, details);
  }

  static forbidden(message = "Access forbidden", code = "FORBIDDEN", details?: unknown): AppError {
    return new AppError(message, code, StatusCodes.FORBIDDEN, details);
  }

  static unauthorized(
    message = "Unauthorized access",
    code = "UNAUTHORIZED",
    details?: unknown,
  ): AppError {
    return new AppError(message, code, StatusCodes.UNAUTHORIZED, details);
  }

  static internal(
    message = "Internal server error",
    code = "INTERNAL_ERROR",
    details?: unknown,
  ): AppError {
    return new AppError(message, code, StatusCodes.INTERNAL_SERVER_ERROR, details);
  }

  static repositoryError(
    message = "Repository operation failed",
    code = "REPOSITORY_ERROR",
    details?: unknown,
  ): AppError {
    return new AppError(message, code, StatusCodes.INTERNAL_SERVER_ERROR, details);
  }

  static validationError(
    message = "Validation error",
    code = "VALIDATION_ERROR",
    details?: unknown,
  ): AppError {
    return new AppError(message, code, StatusCodes.BAD_REQUEST, details);
  }

  static staleSource(): AppError {
    return AppError.conflict(staleSourceError.stale_source.message, "stale_source");
  }

  static conflict(
    message = "Resource already exists",
    code = "CONFLICT",
    details?: unknown,
  ): AppError {
    return new AppError(message, code, StatusCodes.CONFLICT, details);
  }

  static timeout(message = "Request timed out", code = "TIMEOUT", details?: unknown): AppError {
    return new AppError(message, code, StatusCodes.GATEWAY_TIMEOUT, details);
  }

  static tooManyRequests(
    message = "Too many requests",
    code = "TOO_MANY_REQUESTS",
    details?: unknown,
  ): AppError {
    return new AppError(message, code, StatusCodes.TOO_MANY_REQUESTS, details);
  }

  static unavailable(
    message = "Service unavailable",
    code = "SERVICE_UNAVAILABLE",
    details?: unknown,
  ): AppError {
    return new AppError(message, code, StatusCodes.SERVICE_UNAVAILABLE, details);
  }

  /**
   * A refusal under a reason code the contract lists. Its values reach the client in every
   * environment, so the details are typed by that code's schema.
   */
  static reason<C extends ReasonCode>(
    message: string,
    code: C,
    details: ReasonCodeDetails<C>,
    statusCode: number = StatusCodes.BAD_REQUEST,
  ): AppError {
    return new AppError(message, code, statusCode, details);
  }

  /** An error as a refusal a response carries as data, when its code is listed and its values parse. */
  static reasonRefusal(error: AppError): ReasonRefusal | null {
    if (!isReasonCode(error.code)) {
      return null;
    }

    const values = REASON_CODES[error.code].safeParse(error.details);
    return values.success ? { code: error.code, details: values.data } : null;
  }
}

/**
 * Safely executes a repository function and catches any exceptions, converting them to Result
 * Specifically designed for repository operations
 */
export async function tryCatch<T>(
  fn: () => Promise<T> | T,
  errorMapper: (error: unknown) => AppError = defaultRepositoryErrorMapper,
): Promise<Result<T>> {
  try {
    const result = await fn();
    return success(result);
  } catch (error) {
    return failure(errorMapper(error));
  }
}

const repositoryLogger = new Logger("Repository");

/**
 * Every class a repository failure falls into, with the message the caller gets. Drizzle's message
 * holds the statement and its parameters and the driver's can name a host, so the caller gets
 * neither; the log gets the statement and the driver's message.
 */
const REPOSITORY_FAILURES = {
  REPOSITORY_NOT_FOUND: (code: string) => AppError.notFound("The record was not found", code),
  REPOSITORY_DUPLICATE: (code: string) => AppError.conflict("The record already exists", code),
  REPOSITORY_REFERENCE: (code: string) =>
    AppError.badRequest("The record is linked to one that is missing or still in use", code),
  REPOSITORY_ERROR: (code: string) =>
    AppError.repositoryError("The database could not complete the request", code),
};

/**
 * Default error mapper for repository operations
 */
export function defaultRepositoryErrorMapper(error: unknown): AppError {
  if (error instanceof AppError) {
    return error;
  }

  const code = repositoryFailureCode(error);
  const mapped = REPOSITORY_FAILURES[code](code);

  const logObject = {
    msg: "Repository operation failed",
    errorCode: code,
    databaseCode: databaseCodeOf(error),
    databaseMessage: databaseMessageOf(error),
    statement: statementOf(error),
  };
  // A missing record, a duplicate or a broken link is often its caller's to handle, so it is only
  // traced; one that reaches a response is logged there.
  if (mapped.statusCode >= 500) {
    repositoryLogger.error(logObject);
  } else {
    repositoryLogger.debug(logObject);
  }

  return mapped;
}

/**
 * Error mapper for API/external service operations
 * @param error The original error
 * @param context A string describing the operation context
 * @returns AppError instance with appropriate status code and message
 */
export function apiErrorMapper(error: unknown, context?: string): AppError {
  // Return as is if it's already an AppError
  if (error instanceof AppError) {
    return error;
  }

  // Handle Axios errors - check if the error object has isAxiosError property or response property
  if (typeof error === "object" && error !== null) {
    const err = error;

    if (isAxiosError<{ message?: string; error_description?: string } | undefined>(err)) {
      const status = err.response?.status;
      const message =
        err.response?.data?.message ??
        err.response?.data?.error_description ??
        (err.message || "Unknown API error");

      const displayMessage = context ? `${context}: ${message}` : message;

      // Map common HTTP status codes to appropriate AppError types
      switch (status) {
        case 400:
          return AppError.badRequest(displayMessage);
        case 401:
          return AppError.unauthorized(displayMessage);
        case 403:
          return AppError.forbidden(displayMessage);
        case 404:
          return AppError.notFound(displayMessage);
        case 429:
          return AppError.badRequest(displayMessage, "RATE_LIMIT_EXCEEDED");
        case 500:
        case 502:
        case 503:
        case 504:
          return AppError.internal(displayMessage, "SERVICE_UNAVAILABLE");
        default:
          return AppError.internal(displayMessage);
      }
    }
  }

  // Handle generic errors
  const message = error instanceof Error ? error.message : String(error);
  const displayMessage = context ? `${context}: ${message}` : message;

  return AppError.internal(displayMessage);
}

/**
 * Utility for validating with Zod schema and returning Result
 */
export function validate<T>(schema: z.ZodType<T>, data: unknown): Result<T> {
  try {
    const parsed = schema.parse(data);
    return success(parsed);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return failure(
        AppError.validationError("Validation failed", "VALIDATION_ERROR", error.format()),
      );
    }
    return failure(AppError.badRequest("Invalid input"));
  }
}

export class ProtocolValidationError extends AppError {
  constructor(readonly issues: { rule: string; path: string }[]) {
    super("Protocol validation failed", "BAD_REQUEST", 400);
  }
}

export class MissingWorkbookSourceError extends AppError {
  constructor(readonly source: MissingWorkbookSource) {
    super(
      `Cell ${source.cellNumber} references missing ${source.kind} ${source.referenceId}. Replace or remove that cell in the workbook draft.`,
      "missing_workbook_source",
      StatusCodes.CONFLICT,
    );
  }
}
