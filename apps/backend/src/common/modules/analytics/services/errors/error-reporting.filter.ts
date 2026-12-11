import { Catch, HttpException, Logger } from "@nestjs/common";
import type { ArgumentsHost } from "@nestjs/common";
import { BaseExceptionFilter, HttpAdapterHost } from "@nestjs/core";
import { McpExecutionContext } from "@nestjs/mcp";
import { APIError } from "better-auth/api";
import type { Request } from "express";

import { ErrorReporterService } from "./error-reporter.service";

/**
 * Reports server errors that reach Nest, then responds as Nest would. These are the errors the
 * oRPC rethrow plugin hands over, and those from guards and the routes outside oRPC.
 */
@Catch()
export class ErrorReportingFilter extends BaseExceptionFilter {
  private readonly mcpLogger = new Logger(ErrorReportingFilter.name);

  constructor(
    adapterHost: HttpAdapterHost,
    private readonly reporter: ErrorReporterService,
  ) {
    super(adapterHost.httpAdapter);
  }

  override catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType<string>() === "mcp") {
      if (this.reporter.isServerError(exception)) {
        const call = McpExecutionContext.create(host);
        const name = call.getName();
        const kind = call.getKind() === "resource" ? "resource" : "tool";
        const request: unknown = call.getRequest();
        const requestId =
          typeof request === "object" && request !== null
            ? this.reporter.requestIdOf(request)
            : undefined;
        const errorCode = codeOf(exception);
        const details = {
          route: "/mcp",
          status: exception instanceof HttpException ? exception.getStatus() : 500,
          ...(typeof name === "string" && { [kind]: name }),
          ...(errorCode && { errorCode }),
        };
        this.mcpLogger.error({ msg: "MCP request failed", ...details });
        this.reporter.report(withoutMessage(exception), {
          ...details,
          ...(requestId && { request_id: requestId }),
        });
      }
      throw exception;
    }

    if (host.getType() === "http" && this.reporter.isServerError(exception)) {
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

    // Nest answers 500 for an error without the http-errors shape, which Better Auth's lack.
    const isAuthRefusal = exception instanceof APIError && exception.statusCode < 500;
    super.catch(
      isAuthRefusal ? new HttpException(exception.message, exception.statusCode) : exception,
      host,
    );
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

const CLASS_NAME = /^[A-Z][A-Za-z0-9]{0,63}$/;
const ERROR_CODE = /^[A-Z][A-Z0-9_]{0,63}$/;
const FRAME =
  /^ {4}at (?:(?:async )?(?:new )?[\w$.<>]+(?: \[as [\w$]+\])? \()?(?:file:\/\/|node:)?[\w/.@+-]+:\d+:\d+\)?$/;

/** A failure code such as `REPOSITORY_ERROR`, when the error carries one. */
function codeOf(exception: unknown): string | undefined {
  const code: unknown =
    typeof exception === "object" && exception !== null && "code" in exception
      ? exception.code
      : undefined;
  return typeof code === "string" && ERROR_CODE.test(code) ? code : undefined;
}

/**
 * The error's class and stack frames without its message or cause, which can quote what an
 * external agent sent: a driver error repeats the query it ran. Frames are read only after the
 * stack's own header, so a message shaped like a frame is never one.
 */
function withoutMessage(exception: unknown): Error {
  const reported = new Error("MCP call failed");
  if (!(exception instanceof Error)) return reported;
  const name = exception.constructor.name;
  if (CLASS_NAME.test(name)) reported.name = name;
  const header = `${exception.name}${exception.message ? `: ${exception.message}` : ""}\n`;
  const stack = exception.stack ?? "";
  const frames = stack.startsWith(header) ? stack.slice(header.length).split("\n") : [];
  reported.stack = [
    `${reported.name}: ${reported.message}`,
    ...frames.filter((line) => FRAME.test(line)),
  ].join("\n");
  return reported;
}
