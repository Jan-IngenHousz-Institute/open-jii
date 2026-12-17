import type { Logger } from "@nestjs/common";
import { ORPCError } from "@orpc/server";

import { MissingWorkbookSourceError, ProtocolValidationError } from "./fp-utils";
import type { AppError, Failure } from "./fp-utils";

const ORPC_CODE_BY_STATUS: Record<number, string> = {
  400: "BAD_REQUEST",
  401: "UNAUTHORIZED",
  403: "FORBIDDEN",
  404: "NOT_FOUND",
  409: "CONFLICT",
  422: "UNPROCESSABLE_CONTENT",
  429: "TOO_MANY_REQUESTS",
  503: "SERVICE_UNAVAILABLE",
  504: "GATEWAY_TIMEOUT",
};

export function throwOrpcError(
  error: AppError,
  logger: Logger,
  operation?: string,
  context?: string,
): never {
  const logObject: Record<string, unknown> = { msg: error.message, errorCode: error.code };
  if (operation) logObject.operation = operation;
  if (context) logObject.context = context;
  if (error.details) logObject.details = error.details;

  if (error.statusCode >= 500) {
    logger.error(logObject);
  } else {
    logger.warn(logObject);
  }

  const code =
    error.code === "stale_source" || error instanceof MissingWorkbookSourceError
      ? error.code
      : (ORPC_CODE_BY_STATUS[error.statusCode] ?? "INTERNAL_SERVER_ERROR");
  throw Object.assign(
    new ORPCError(code, {
      message: error.message,
      // What was logged rides along for the error report. oRPC never sends a cause to the client.
      cause: logObject,
      data:
        error instanceof MissingWorkbookSourceError
          ? error.source
          : {
              code: error.code,
              ...(error instanceof ProtocolValidationError ? { issues: error.issues } : {}),
              ...(process.env.NODE_ENV !== "production" && error.details
                ? { details: error.details }
                : {}),
            },
    }),
    { status: error.statusCode },
  );
}

export function throwOrpcFailure(
  failure: Failure<AppError>,
  logger: Logger,
  operation?: string,
  context?: string,
): never {
  return throwOrpcError(failure.error, logger, operation, context);
}
