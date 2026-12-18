import { INTERNAL_ERROR, ProtocolError } from "@modelcontextprotocol/server";
import { HttpException, Injectable } from "@nestjs/common";
import { COMMON_ERROR_STATUSES } from "@orpc/client";
import { ORPCError } from "@orpc/server";
import { APIError } from "better-auth/api";

import { getPostHogServerClient, reportException } from "@repo/analytics/server";
import { TOOL_REGISTRY } from "@repo/mcp/tool-registry";

import { agentLogFields, isRequestId } from "../../../../config/agent-log-fields";
import {
  agentBridgedRequest,
  agentCaller,
  agentLogClientId,
  bridgedOperation,
} from "../../../../config/agent-requests";
import { classNameOf } from "../../../../utils/error-names";
import { errorStatus } from "../../../../utils/openapi-compat";
import { AnalyticsConfigService } from "../config/config.service";

/**
 * Sends server errors to PostHog error tracking, where they are grouped into issues that alert and
 * can be picked up.
 */
@Injectable()
export class ErrorReporterService {
  constructor(private readonly configService: AnalyticsConfigService) {}

  /* v8 ignore next 3 */
  protected getPostHogClient(): ReturnType<typeof getPostHogServerClient> {
    return getPostHogServerClient();
  }

  /** A server error points at a bug; a 4xx is the caller's mistake and is left out. */
  isServerError(error: unknown): boolean {
    if (error instanceof ProtocolError) {
      return error.code === INTERNAL_ERROR;
    }
    return httpStatusOf(error) >= 500;
  }

  /**
   * `$exception_fingerprint` in the properties groups errors thrown from one shared line (such as
   * `throwOrpcError`) by what went wrong rather than by where they were thrown. Without a user id,
   * the one `withRequest` set for the running request applies.
   */
  report(error: unknown, properties: Record<string, unknown> = {}, userId?: string): void {
    const bridge = agentBridgedRequest();
    if (bridge) {
      const { request } = bridge;
      const code: unknown = error instanceof ORPCError ? error.code : undefined;
      const errorCode =
        typeof code === "string" && Object.hasOwn(COMMON_ERROR_STATUSES, code) ? code : undefined;
      const details = agentLogFields({
        tool: TOOL_REGISTRY.call_operation.name,
        clientId: agentLogClientId(agentCaller()),
        operation: bridgedOperation(request),
        status: httpStatusOf(error),
        errorName: error instanceof Error ? classNameOf(error) : undefined,
        errorCode,
      });
      const operation = typeof details.operation === "string" ? details.operation : "unknown";
      const status = typeof details.status === "number" ? details.status : 500;
      const requestId = this.requestIdOf(request);
      const reported = new Error("MCP operation failed");
      if (typeof details.errorName === "string") reported.name = details.errorName;
      reported.stack = `${reported.name}: ${reported.message}`;
      this.capture(
        reported,
        {
          ...details,
          ...(isRequestId(requestId) && { request_id: requestId }),
          $exception_fingerprint: `mcp-operation:${operation}:${status}:${reported.name}:${errorCode ?? "unknown"}`,
        },
        this.userIdOf(request),
        () => {
          bridge.reportedStatus = status;
        },
      );
      return;
    }
    this.capture(error, properties, userId);
  }

  private capture(
    error: unknown,
    properties: Record<string, unknown>,
    userId?: string,
    onCaptured?: () => void,
  ): void {
    void reportException(this.getPostHogClient(), error, {
      service: "backend",
      environment: this.configService.environment,
      distinctId: userId,
      properties,
      onCaptured,
    });
  }

  /**
   * Runs `fn` as this request, so every error reported while it runs, across awaits, carries its
   * user and the request id its log lines carry.
   */
  withRequest<T>(request: object, fn: () => T): T {
    if (agentBridgedRequest()) return fn();
    const client = this.getPostHogClient();
    if (client === null) {
      return fn();
    }

    const requestId = this.requestIdOf(request);
    return client.withContext(
      {
        distinctId: this.userIdOf(request),
        properties: requestId === undefined ? {} : { request_id: requestId },
      },
      fn,
      { fresh: true },
    );
  }

  /** The id pino gave the request, which every log line of it carries. */
  requestIdOf(request: object): string | undefined {
    const id: unknown = "id" in request ? request.id : undefined;
    return typeof id === "string" || typeof id === "number" ? String(id) : undefined;
  }

  /** The signed-in user's id, which the Better Auth guard puts on the request. */
  userIdOf(request: object): string | undefined {
    const user: unknown = "user" in request ? request.user : undefined;
    return typeof user === "object" && user !== null && "id" in user && typeof user.id === "string"
      ? user.id
      : undefined;
  }
}

function httpStatusOf(error: unknown): number {
  if (error instanceof HttpException) return error.getStatus();
  if (error instanceof ORPCError) return errorStatus(error);
  if (error instanceof APIError) return error.statusCode;
  return 500;
}
