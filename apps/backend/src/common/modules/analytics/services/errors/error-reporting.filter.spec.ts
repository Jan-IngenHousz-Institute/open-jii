import { ProtocolError, ProtocolErrorCode } from "@modelcontextprotocol/server";
import { HttpException, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { BaseExceptionFilter, HttpAdapterHost } from "@nestjs/core";
import { ExecutionContextHost } from "@nestjs/core/helpers/execution-context-host";
import { APIError } from "better-auth/api";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AnalyticsConfigService } from "../config/config.service";
import { ErrorReporterService } from "./error-reporter.service";
import { ErrorReportingFilter } from "./error-reporting.filter";

class RecordingReporter extends ErrorReporterService {
  readonly reports: { error: unknown; properties: Record<string, unknown>; userId?: string }[] = [];

  override report(error: unknown, properties: Record<string, unknown> = {}, userId?: string): void {
    this.reports.push({ error, properties, userId });
  }
}

const reporter = new RecordingReporter(
  new AnalyticsConfigService(
    new ConfigService({
      analytics: { posthogKey: "phc_test", posthogHost: "https://eu.i.posthog.com" },
    }),
  ),
);
const filter = new ErrorReportingFilter(new HttpAdapterHost(), reporter);

// Nest's own host, typed "http" by default, with the request as its first argument.
function httpHost(request: Record<string, unknown>, response: object = {}): ExecutionContextHost {
  return new ExecutionContextHost([request, response, vi.fn()]);
}

let respond: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  reporter.reports.length = 0;
  respond = vi.spyOn(BaseExceptionFilter.prototype, "catch").mockImplementation(() => undefined);
});

describe("ErrorReportingFilter", () => {
  it("reports an unexpected error under its route pattern and user, then responds as Nest would", () => {
    const error = new TypeError("undefined is not a function");
    const host = httpHost({
      user: { id: "user-1" },
      id: "req-1",
      method: "POST",
      path: "/api/v1/experiments/42/data/uploads",
      route: { path: "/api/v1/experiments/:id/data/uploads" },
    });

    filter.catch(error, host);

    expect(reporter.reports).toEqual([
      {
        error,
        properties: {
          http_method: "POST",
          route: "/api/v1/experiments/:id/data/uploads",
          status: 500,
          request_id: "req-1",
        },
        userId: "user-1",
      },
    ]);
    expect(respond).toHaveBeenCalledWith(error, host);
  });

  it("falls back to the path when no route matched", () => {
    filter.catch(new HttpException("bad gateway", 502), httpHost({ method: "GET", path: "/x" }));

    expect(reporter.reports[0]?.properties).toEqual({
      http_method: "GET",
      route: "/x",
      status: 502,
      request_id: undefined,
    });
  });

  it("does not report a client error, but still responds", () => {
    const missing = new HttpException("missing", 404);

    filter.catch(missing, httpHost({ method: "GET", path: "/x" }));

    expect(reporter.reports).toEqual([]);
    expect(respond).toHaveBeenCalled();
  });

  it("answers a Better Auth refusal with its own status, and does not report it", () => {
    const host = httpHost({ method: "GET", path: "/x" });

    filter.catch(new APIError("FORBIDDEN", { message: "Invalid API key." }), host);

    expect(reporter.reports).toEqual([]);
    expect(respond).toHaveBeenCalledWith(new HttpException("Invalid API key.", 403), host);
  });

  it.each([
    { tryAgainIn: 1500, retryAfter: "2" },
    { tryAgainIn: 0, retryAfter: "1" },
  ])(
    "answers a rate-limited API key due again in $tryAgainIn ms with Retry-After $retryAfter",
    ({ tryAgainIn, retryAfter }) => {
      const response = new ServerResponse(new IncomingMessage(new Socket()));
      const host = httpHost({ method: "GET", path: "/x" }, response);

      filter.catch(
        new APIError("TOO_MANY_REQUESTS", {
          message: "Rate limit exceeded.",
          code: "RATE_LIMITED",
          details: { tryAgainIn },
        }),
        host,
      );

      expect(response.getHeader("Retry-After")).toBe(retryAfter);
      expect(respond).toHaveBeenCalledWith(new HttpException("Rate limit exceeded.", 429), host);
    },
  );

  it.each([
    new APIError("TOO_MANY_REQUESTS", { message: "Too many requests." }),
    new APIError("UNAUTHORIZED", { message: "Invalid API key." }),
  ])("leaves Retry-After off a $statusCode refusal that gives no wait", (refusal) => {
    const response = new ServerResponse(new IncomingMessage(new Socket()));
    const host = httpHost({ method: "GET", path: "/x" }, response);

    filter.catch(refusal, host);

    expect(response.getHeader("Retry-After")).toBeUndefined();
    expect(respond).toHaveBeenCalledWith(
      new HttpException(refusal.message, refusal.statusCode),
      host,
    );
  });

  it("reports a Better Auth failure and leaves its response to Nest", () => {
    const failure = new APIError("INTERNAL_SERVER_ERROR", { message: "connect ECONNREFUSED" });
    const host = httpHost({ method: "GET", path: "/x" });

    filter.catch(failure, host);

    expect(reporter.reports.map(({ error }) => error)).toEqual([failure]);
    expect(respond).toHaveBeenCalledWith(failure, host);
  });

  it("rethrows the original error for an MCP tool call", () => {
    const error = new HttpException("No access to this resource", 403);
    const host = new ExecutionContextHost([{}, {}]);
    host.setType("mcp");

    expect(() => filter.catch(error, host)).toThrow(error);
    expect(reporter.reports).toEqual([]);
    expect(respond).not.toHaveBeenCalled();
  });

  it("rethrows an MCP refusal answered as a protocol error without logging or reporting it", () => {
    const error = new ProtocolError(ProtocolErrorCode.InvalidParams, "You cannot read this macro", {
      uri: "openjii://macro/42",
      status: 403,
    });
    const host = new ExecutionContextHost([{}, {}]);
    host.setType("mcp");
    const log = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
    try {
      expect(() => filter.catch(error, host)).toThrow(error);
      expect(log).not.toHaveBeenCalled();
      expect(reporter.reports).toEqual([]);
    } finally {
      log.mockRestore();
    }
  });

  it.each([
    ["tool", "search"],
    ["resource", "experiment"],
  ] as const)(
    "logs and reports an unexpected MCP %s failure by its name before rethrowing it",
    (kind, name) => {
      const error = new TypeError("Tool failed");
      const host = new ExecutionContextHost([{}, { kind, name }]);
      host.setType("mcp");
      const log = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
      try {
        expect(() => filter.catch(error, host)).toThrow(error);
        expect(log).toHaveBeenCalledWith({
          msg: "MCP request failed",
          route: "/mcp",
          status: 500,
          [kind]: name,
        });
        expect(reporter.reports).toEqual([
          {
            error: expect.any(Error) as unknown,
            properties: { route: "/mcp", status: 500, [kind]: name },
          },
        ]);
        const reported = reporter.reports[0]?.error as Error;
        expect(reported.name).toBe("TypeError");
        expect(reported.stack?.split("\n").slice(1)).toEqual(
          error.stack
            ?.split("\n")
            .filter((line) => line.startsWith("    at ") && /:\d+:\d+\)?$/.test(line)),
        );
        expect(respond).not.toHaveBeenCalled();
      } finally {
        log.mockRestore();
      }
    },
  );

  it("reports an MCP tool failure without the message or cause that quote the agent", () => {
    const sentinel = "agent-argument-7f3c";
    const error = new Error(`Failed query: select 1\nparams: ${sentinel}`, {
      cause: new Error(`invalid input "${sentinel}"`),
    });
    const host = new ExecutionContextHost([{}, { kind: "tool", name: "search" }]);
    host.setType("mcp");
    const log = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
    try {
      expect(() => filter.catch(error, host)).toThrow(error);
      const reported = reporter.reports[0]?.error as Error;
      expect(reported.message).toBe("MCP call failed");
      expect(reported.cause).toBeUndefined();
      expect(JSON.stringify([reported.stack, reported.message, log.mock.calls])).not.toContain(
        sentinel,
      );
    } finally {
      log.mockRestore();
    }
  });

  it.each(["tool", "resource"])("drops unapproved MCP %s failure properties", (kind) => {
    const sentinel = "agent-argument-7f3c";
    const error = Object.assign(new HttpException(sentinel, 999), { code: sentinel });
    const host = new ExecutionContextHost([
      {},
      { kind, name: sentinel, request: { id: sentinel } },
    ]);
    host.setType("mcp");
    const log = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
    try {
      expect(() => filter.catch(error, host)).toThrow(error);
      expect(reporter.reports[0]?.properties).toEqual({ route: "/mcp" });
      expect(log).toHaveBeenCalledWith({ msg: "MCP request failed", route: "/mcp" });
    } finally {
      log.mockRestore();
    }
  });

  it("reports only a class-like name and real frames of an error shaped by the agent", () => {
    const sentinel = "agent-argument-7f3c";
    const error = new TypeError(
      `bad input\n    at ${sentinel} (/app/${sentinel}.js:1:1)\n    at /app/${sentinel}:2:3`,
    );
    error.name = `${sentinel}: forged`;
    const host = new ExecutionContextHost([{}, { kind: "tool", name: "search" }]);
    host.setType("mcp");
    const log = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
    try {
      expect(() => filter.catch(error, host)).toThrow(error);
      const reported = reporter.reports[0]?.error as Error;
      expect(reported.name).toBe("TypeError");
      expect(JSON.stringify([reported.stack, reporter.reports, log.mock.calls])).not.toContain(
        sentinel,
      );
    } finally {
      log.mockRestore();
    }
  });

  it("reports the failure code and request of an MCP failure, for an operator to look up", () => {
    const error = Object.assign(new HttpException("The database could not complete it", 500), {
      code: "REPOSITORY_ERROR",
    });
    const host = new ExecutionContextHost([
      {},
      { kind: "tool", name: "search", request: { id: "1-5759e988-bd862e3fe1be46a994272793" } },
    ]);
    host.setType("mcp");
    const log = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
    try {
      expect(() => filter.catch(error, host)).toThrow(error);
      expect(reporter.reports[0]?.properties).toEqual({
        route: "/mcp",
        status: 500,
        tool: "search",
        errorCode: "REPOSITORY_ERROR",
        request_id: "1-5759e988-bd862e3fe1be46a994272793",
      });
    } finally {
      log.mockRestore();
    }
  });
});
