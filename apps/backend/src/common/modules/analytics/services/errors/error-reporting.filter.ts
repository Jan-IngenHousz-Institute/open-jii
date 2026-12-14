import { Catch, HttpException, Logger } from "@nestjs/common";
import type { ArgumentsHost } from "@nestjs/common";
import { BaseExceptionFilter, HttpAdapterHost } from "@nestjs/core";
import { McpExecutionContext } from "@nestjs/mcp";
import { ORPCHttpException } from "@orpc/nest";
import { APIError } from "better-auth/api";
import type { Request, Response } from "express";

import { agentLogFields, isRequestId } from "../../../../config/agent-log-fields";
import { agentCaller, agentLogClientId } from "../../../../config/agent-requests";
import { classNameOf, errorCodeOf } from "../../../../utils/error-names";
import { MCP_PATH } from "../../../mcp/services/auth/mcp-routes";
import { ReportedOperationFailure } from "../../../mcp/services/dispatch/internal-operation-dispatch";
import { ErrorReporterService } from "./error-reporter.service";

/**
 * Respond through Nest for HTTP errors. The oRPC interceptor handles its own server errors,
 * leaving this filter to report unexpected failures from guards and other routes.
 */
@Catch()
export class ErrorReportingFilter extends BaseExceptionFilter {
  constructor(
    adapterHost: HttpAdapterHost,
    private readonly reporter: ErrorReporterService,
  ) {
    super(adapterHost.httpAdapter);
  }

  override catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType<string>() === "mcp") {
      const call = McpExecutionContext.create(host);
      reportMcpFailure(
        this.reporter,
        exception,
        call.getKind() === "resource" ? "resource" : "tool",
        call.getName(),
        call.getRequest(),
      );
      throw exception;
    }

    // The oRPC interceptor reports only server errors. Client refusals need no report.
    if (
      host.getType() === "http" &&
      !(exception instanceof ORPCHttpException) &&
      this.reporter.isServerError(exception)
    ) {
      const request = host.switchToHttp().getRequest<Request>();
      // A filter runs after the request's context has closed, so the user is passed on.
      this.reporter.report(
        exception,
        {
          http_method: request.method,
          route: this.routeOf(request),
          status: exception instanceof HttpException ? exception.getStatus() : 500,
          request_id: this.reporter.requestIdOf(request),
        },
        this.reporter.userIdOf(request),
      );
    }

    const retryAfter = this.retryAfterOf(exception);
    if (retryAfter !== undefined) {
      host.switchToHttp().getResponse<Response>().setHeader("Retry-After", retryAfter);
    }

    // Nest answers 500 for an error without the http-errors shape, which Better Auth's lack.
    const isAuthRefusal = exception instanceof APIError && exception.statusCode < 500;
    super.catch(
      isAuthRefusal ? new HttpException(exception.message, exception.statusCode) : exception,
      host,
    );
  }

  // A key over its rate limit gives the wait in milliseconds; Retry-After counts whole seconds.
  private retryAfterOf(exception: unknown): string | undefined {
    if (!(exception instanceof APIError) || exception.statusCode !== 429) {
      return undefined;
    }

    const details: unknown = exception.body?.details;
    return typeof details === "object" &&
      details !== null &&
      "tryAgainIn" in details &&
      typeof details.tryAgainIn === "number"
      ? String(Math.max(1, Math.ceil(details.tryAgainIn / 1000)))
      : undefined;
  }

  // The matched route pattern when Express has one, so ids in the path do not split an issue.
  private routeOf(request: Request): string {
    const route: unknown = request.route;
    return typeof route === "object" &&
      route !== null &&
      "path" in route &&
      typeof route.path === "string"
      ? route.path
      : request.path;
  }
}

const FRAME =
  /^ {4}at (?:(?:async )?(?:new )?[\w$.<>]+(?: \[as [\w$]+\])? \()?(?:file:\/\/|node:)?[\w/.@+-]+:\d+:\d+\)?$/;

/**
 * The error's class and stack frames without its message or cause, which can quote what an
 * external agent sent: a driver error repeats the query it ran. Frames are read only after the
 * stack's own header, so a message shaped like a frame is never one.
 */
function withoutMessage(exception: unknown): Error {
  const reported = new Error("MCP call failed");
  if (!(exception instanceof Error)) return reported;
  const name = classNameOf(exception);
  if (name) reported.name = name;
  const header = `${exception.name}${exception.message ? `: ${exception.message}` : ""}\n`;
  const stack = exception.stack ?? "";
  const frames = stack.startsWith(header) ? stack.slice(header.length).split("\n") : [];
  reported.stack = [
    `${reported.name}: ${reported.message}`,
    ...frames.filter((line) => FRAME.test(line)),
  ].join("\n");
  return reported;
}

const mcpLogger = new Logger(ErrorReportingFilter.name);

// Generated oRPC tools translate exceptions before Nest can run its filter.
export function reportMcpFailure(
  reporter: ErrorReporterService,
  exception: unknown,
  kind: "tool" | "resource",
  name: string | undefined,
  request: unknown,
): void {
  if (!reporter.isServerError(exception)) return;
  const requestId =
    typeof request === "object" && request !== null ? reporter.requestIdOf(request) : undefined;
  const errorCode = errorCodeOf(exception);
  const details = agentLogFields({
    route: MCP_PATH,
    status: exception instanceof HttpException ? exception.getStatus() : 500,
    [kind]: name,
    clientId: agentLogClientId(agentCaller()),
    errorCode,
  });
  mcpLogger.error({ msg: "MCP request failed", ...details });
  if (!(exception instanceof ReportedOperationFailure)) {
    reporter.report(withoutMessage(exception), {
      ...details,
      ...(isRequestId(requestId) && { request_id: requestId }),
    });
  }
}
