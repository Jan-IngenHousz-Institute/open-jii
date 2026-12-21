import { HttpException } from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";
import { once } from "node:events";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { onTestFinished } from "vitest";

import { sql, workbooks } from "@repo/database";

import { useMcpHarness } from "../../../../../test/mcp/mcp-harness";
import {
  ConfirmedWriteFailure,
  InternalOperationDispatch,
  MAX_OPERATION_RESPONSE_BYTES,
  OPERATION_CANCELLED_STATUS,
  OPERATION_TIMEOUT_MS,
} from "./internal-operation-dispatch";
import type { OperationLimits } from "./internal-operation-dispatch";

const { app } = useMcpHarness();

const NO_ANSWER = "The read did not return an answer this tool can pass on.";
describe("internal operation dispatch", () => {
  async function principal() {
    const id = await app.createTestUser({
      name: "Dispatch Researcher",
      email: "dispatch@example.com",
    });
    await app.createWorkbook({ name: "Dispatch workbook", createdBy: id, visibility: "private" });
    return { id, name: "Dispatch Researcher", email: "dispatch@example.com" };
  }

  function dispatchWith(limits: Partial<OperationLimits> = {}) {
    return new InternalOperationDispatch(app.module.get(HttpAdapterHost), {
      timeoutMs: OPERATION_TIMEOUT_MS,
      maxResponseBytes: MAX_OPERATION_RESPONSE_BYTES,
      ...limits,
    });
  }

  function respondingWith(
    answer: (response: ServerResponse) => void,
    limits: Partial<OperationLimits> = {},
  ) {
    const server = createServer((_req, res) => answer(res));
    const dispatch = new InternalOperationDispatch(
      { httpAdapter: { getHttpServer: () => server } } as unknown as HttpAdapterHost,
      {
        timeoutMs: OPERATION_TIMEOUT_MS,
        maxResponseBytes: MAX_OPERATION_RESPONSE_BYTES,
        ...limits,
      },
    );
    onTestFinished(() => dispatch.onApplicationShutdown());
    return dispatch;
  }

  it("confirms a declared 204 exactly once and returns null without parsing a body", async () => {
    const dispatch = respondingWith((res) => res.writeHead(204).end());
    const onWriteConfirmed = vi.fn();
    const onSuccess = vi.fn();
    await expect(
      dispatch.execute(
        { method: "DELETE", path: "/api/v1/workbooks", noContent: true },
        await principal(),
        { onWriteConfirmed, onSuccess },
        "write",
      ),
    ).resolves.toBeNull();
    expect(onWriteConfirmed).toHaveBeenCalledOnce();
    expect(onSuccess).toHaveBeenCalledWith(204, expect.any(Object));
  });

  it.each(["read", "write"] as const)(
    "distinguishes a rejected %s response from a failed mutation",
    async (access) => {
      const dispatch = respondingWith((res) => res.writeHead(200).end("private"));
      const onWriteConfirmed = vi.fn();
      const failure = new Error("unexpected status");
      const result = dispatch.execute(
        { method: access === "write" ? "POST" : "GET", path: "/api/v1/workbooks" },
        await principal(),
        {
          onWriteConfirmed,
          onSuccess() {
            throw failure;
          },
        },
        access,
      );
      if (access === "write") {
        await expect(result).rejects.toBeInstanceOf(ConfirmedWriteFailure);
        expect(onWriteConfirmed).toHaveBeenCalledOnce();
      } else {
        await expect(result).rejects.toBe(failure);
        expect(onWriteConfirmed).not.toHaveBeenCalled();
      }
    },
  );

  it("does not claim success when a rejected write has an oversized response", async () => {
    const dispatch = respondingWith(
      (res) =>
        res
          .writeHead(409, { "content-type": "application/json" })
          .end(JSON.stringify({ message: "private error" })),
      { maxResponseBytes: 8 },
    );
    const onWriteConfirmed = vi.fn();
    await expect(
      dispatch.execute(
        { method: "POST", path: "/api/v1/workbooks" },
        await principal(),
        { onWriteConfirmed },
        "write",
      ),
    ).rejects.toMatchObject({
      status: 502,
      message:
        "Write response too large. Narrow the request. Check Connected apps before retrying.",
    });
    expect(onWriteConfirmed).not.toHaveBeenCalled();
  });

  it("leaves a write unconfirmed when the response headers miss the deadline", async () => {
    const dispatch = respondingWith(() => undefined, { timeoutMs: 50 });
    const onWriteConfirmed = vi.fn();
    await expect(
      dispatch.execute(
        { method: "POST", path: "/api/v1/workbooks" },
        await principal(),
        { onWriteConfirmed },
        "write",
      ),
    ).rejects.toMatchObject({
      status: 504,
      message: "Write outcome unknown. Check Connected apps before retrying.",
    });
    expect(onWriteConfirmed).not.toHaveBeenCalled();
  });

  it("listens on the loopback address only and closes on shutdown", async () => {
    const user = await principal();
    const served = app.module.get(InternalOperationDispatch);
    await served.get("/api/v1/workbooks", user);
    expect(served.address()?.address).toBe("127.0.0.1");

    const dispatch = dispatchWith();
    await expect(dispatch.get("/api/v1/workbooks", user)).resolves.toMatchObject([
      { name: "Dispatch workbook" },
    ]);
    const port = dispatch.address()?.port;
    expect(dispatch.address()?.address).toBe("127.0.0.1");
    dispatch.onApplicationShutdown();
    expect(dispatch.address()).toBeNull();
    await expect(fetch(`http://127.0.0.1:${port}/api/v1/workbooks`)).rejects.toThrow();
  });

  it("accepts each dispatch value once, for its own path and method only", async () => {
    const user = await principal();
    const statuses: number[] = [];
    class Replaying extends InternalOperationDispatch {
      protected override async send(sent: Parameters<InternalOperationDispatch["send"]>[0]) {
        const status = async (changes: Partial<typeof sent>) => {
          const response = await super.send({ ...sent, ...changes });
          response.resume();
          return response.statusCode ?? 0;
        };
        if (sent.path.endsWith("?mode=other-path")) {
          statuses.push(await status({ path: "/api/v1/macros" }));
        } else if (sent.path.endsWith("?mode=post")) {
          statuses.push(await status({ method: "POST" }));
        } else {
          statuses.push(await status({}), await status({}));
        }
        return super.send(sent);
      }
    }
    const dispatch = new Replaying(app.module.get(HttpAdapterHost));
    try {
      for (const mode of ["other-path", "post", "replay"]) {
        await expect(dispatch.get(`/api/v1/workbooks?mode=${mode}`, user)).rejects.toThrow(
          "The read did not return an answer this tool can pass on.",
        );
      }
      expect(statuses).toEqual([401, 401, 200, 401]);
    } finally {
      dispatch.onApplicationShutdown();
    }
  });

  it("ends a read past its time limit with a message to narrow the request", async () => {
    const user = await principal();
    const dispatch = dispatchWith({ timeoutMs: 1 });
    try {
      await expect(dispatch.get("/api/v1/workbooks", user)).rejects.toMatchObject({
        status: 504,
        message:
          "The read took longer than 0.001 seconds. Narrow the request, for example with a search " +
          "term or a page, and try again.",
      });
      await expect(
        app.module.get(InternalOperationDispatch).get("/api/v1/workbooks", user),
      ).resolves.toHaveLength(1);
    } finally {
      dispatch.onApplicationShutdown();
    }
  });

  it("preserves a failure unrelated to the caller's abort", async () => {
    const user = await principal();
    const caller = new AbortController();
    const failure = new Error("Unrelated connection failure");
    class BrokenDispatch extends InternalOperationDispatch {
      protected override send(): Promise<IncomingMessage> {
        caller.abort();
        return Promise.reject(failure);
      }
    }
    const dispatch = new BrokenDispatch(app.module.get(HttpAdapterHost));
    try {
      await expect(dispatch.get("/api/v1/workbooks", user, { signal: caller.signal })).rejects.toBe(
        failure,
      );
    } finally {
      dispatch.onApplicationShutdown();
    }
  });

  it("cancels the read after the response headers have arrived", async () => {
    const user = await principal();
    const caller = new AbortController();
    const upstream = createServer((_request, response) => {
      response.writeHead(200, { "content-type": "application/json" }).flushHeaders();
    });
    class StreamedDispatch extends InternalOperationDispatch {
      protected override async send(sent: Parameters<InternalOperationDispatch["send"]>[0]) {
        const response = await super.send(sent);
        setImmediate(() => caller.abort());
        return response;
      }
    }
    const dispatch = new StreamedDispatch({
      httpAdapter: { getHttpServer: () => upstream },
    } as unknown as HttpAdapterHost);
    try {
      await expect(
        dispatch.get("/api/v1/workbooks", user, { signal: caller.signal }),
      ).rejects.toMatchObject({ status: OPERATION_CANCELLED_STATUS });
    } finally {
      dispatch.onApplicationShutdown();
    }
  });

  it("abandons the read and its dispatch value when the caller leaves mid-read", async () => {
    const user = await principal();
    class Watched extends InternalOperationDispatch {
      get waiting() {
        return this.pending.size;
      }
    }
    const dispatch = new Watched(app.module.get(HttpAdapterHost));
    const server = app.module.get(HttpAdapterHost).httpAdapter.getHttpServer() as Server;
    const caller = new AbortController();
    let inner: ServerResponse | undefined;
    const arrived = (request: IncomingMessage, response: ServerResponse) => {
      if (request.url !== "/api/v1/workbooks") return;
      inner = response;
      caller.abort();
    };
    let release = () => undefined as void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let locked = () => undefined as void;
    const lockTaken = new Promise<void>((resolve) => (locked = resolve));
    // Holding the table keeps the inner handler waiting on its query when the caller leaves.
    const lock = app.database.transaction(async (tx) => {
      await tx.execute(sql`lock table ${workbooks} in access exclusive mode`);
      locked();
      await held;
    });
    await lockTaken;
    server.on("request", arrived);
    try {
      await expect(
        dispatch.get("/api/v1/workbooks", user, { signal: caller.signal }),
      ).rejects.toMatchObject({
        message: "The read was cancelled.",
        status: OPERATION_CANCELLED_STATUS,
      });
      expect(dispatch.waiting).toBe(0);
      if (!inner) throw new Error("The read never reached the API");
      if (!inner.closed) await once(inner, "close");
      expect(inner.writableFinished).toBe(false);
    } finally {
      server.off("request", arrived);
      release();
      await lock;
      dispatch.onApplicationShutdown();
    }
  });

  it("ends a read whose answer passes the size limit with a message to narrow the request", async () => {
    const user = await principal();
    const dispatch = dispatchWith({ maxResponseBytes: 64 });
    try {
      await expect(dispatch.get("/api/v1/workbooks", user)).rejects.toThrow(
        /larger than .* MiB\. Narrow the request, for example with a search term, a page or a smaller pageSize/,
      );
    } finally {
      dispatch.onApplicationShutdown();
    }
  });

  it("passes on a route's own refusal but no server error text or unmatched path", async () => {
    const user = await principal();
    const served = app.module.get(InternalOperationDispatch);
    const missing = crypto.randomUUID();
    await expect(served.get(`/api/v1/workbooks/${missing}/versions`, user)).rejects.toMatchObject({
      status: 404,
      message: `workbook with ID ${missing} not found`,
    });

    const unmatched = "/api/v1/sentinel-unmatched-route";
    const hidden = await served.get(unmatched, user).catch((error: unknown) => error);
    expect(hidden).toBeInstanceOf(HttpException);
    expect(hidden).toMatchObject({ status: 502, message: NO_ANSWER });
    expect(JSON.stringify((hidden as HttpException).getResponse())).not.toContain("sentinel");

    const diagnostic = "sentinel-diagnostic: relation users at db-host-7";
    const failing = createServer((_request, response) => {
      response
        .writeHead(500, { "content-type": "application/json" })
        .end(JSON.stringify({ statusCode: 500, message: diagnostic }));
    });
    const dispatch = new InternalOperationDispatch({
      httpAdapter: { getHttpServer: () => failing },
    } as unknown as HttpAdapterHost);
    try {
      const failed = await dispatch.get("/api/v1/workbooks", user).catch((error: unknown) => error);
      expect(failed).toMatchObject({ status: 502, message: NO_ANSWER });
      expect(JSON.stringify((failed as HttpException).getResponse())).not.toContain("sentinel");
    } finally {
      dispatch.onApplicationShutdown();
    }
  });
});
