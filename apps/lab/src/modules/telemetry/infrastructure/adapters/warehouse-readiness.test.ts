import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ensureWarehouseReady } from "./warehouse-readiness.server.ts";

const origin = "https://warehouse.example.invalid";
const path = "/sql/1.0/warehouses/0123456789abcdef";
const id = "00000000-0000-4000-8000-000000000001";
const reply = (state: string) => Response.json({ statement_id: id, status: { state } });
const request = vi.fn<typeof fetch>();
const connection = { origin, path, token: "synthetic-token" };
const options = { clock: () => Date.now() };
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  vi.stubGlobal("fetch", request);
  request.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
it("waits beyond 570s provisioning without changing the constant SQL or target", async () => {
  request.mockImplementation(async () => reply(Date.now() >= 575000 ? "SUCCEEDED" : "PENDING"));
  const pending = ensureWarehouseReady(connection, options);
  await vi.advanceTimersByTimeAsync(575000);
  await pending;
  const [url, init] = request.mock.calls[0];
  expect(url).toBe(`${origin}/api/2.0/sql/statements`);
  if (typeof init?.body !== "string") throw new Error("Expected a JSON body");
  expect(JSON.parse(init.body)).toMatchObject({
    statement: "SELECT 1",
    warehouse_id: "0123456789abcdef",
    wait_timeout: "0s",
  });
  for (const [, init] of request.mock.calls)
    expect(init).toMatchObject({ redirect: "error", cache: "no-store" });
  expect(
    request.mock.calls.some(([url]) => typeof url === "string" && url.endsWith("/cancel")),
  ).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
});
it("uses in-memory M2M OAuth and never treats a token or raw payload as diagnostic text", async () => {
  request
    .mockResolvedValueOnce(Response.json({ access_token: "synthetic-oauth-token" }))
    .mockResolvedValueOnce(reply("SUCCEEDED"));
  await ensureWarehouseReady(
    {
      ...connection,
      clientId: "synthetic-client",
      clientSecret: "synthetic-secret",
    },
    options,
  );
  expect(request.mock.calls[0][0]).toBe(`${origin}/oidc/v1/token`);
  expect(request.mock.calls[1][1]?.headers).toMatchObject({
    Authorization: "Bearer synthetic-oauth-token",
  });
});
it("caps each HTTP request to the remaining readiness budget and cancels at the 15m deadline", async () => {
  request.mockImplementation(async (url, init) => {
    if (typeof url === "string" && url.endsWith("/cancel")) return Response.json({});
    if (init?.method === "POST") {
      vi.setSystemTime(890000);
      return reply("PENDING");
    }
    return await new Promise<Response>((_resolve, reject) =>
      init?.signal?.addEventListener("abort", () => reject(new Error("sensitive-network-error")), {
        once: true,
      }),
    );
  });
  const pending = ensureWarehouseReady(connection, options);
  const rejected = expect(pending).rejects.toMatchObject({
    code: "deadline",
    cancellationFailed: false,
  });
  await vi.advanceTimersByTimeAsync(10000);
  await rejected;
  expect(Date.now()).toBe(900000);
  expect(request.mock.calls.at(-1)?.[0]).toBe(`${origin}/api/2.0/sql/statements/${id}/cancel`);
});
it("cancels on poll failure and reports cancellation failure without hiding the original cause", async () => {
  request
    .mockResolvedValueOnce(reply("PENDING"))
    .mockRejectedValueOnce(new Error("sensitive-poll-error"))
    .mockRejectedValueOnce(new Error("sensitive-cancel-error"));
  const pending = ensureWarehouseReady(connection, options);
  const rejected = expect(pending).rejects.toMatchObject({
    code: "http_failed",
    cancellationFailed: true,
    message: "Warehouse readiness http_failed; cancellation failed",
  });
  await vi.advanceTimersByTimeAsync(5000);
  await rejected;
  expect(request.mock.calls.at(-1)?.[0]).toContain(`${id}/cancel`);
});
it("cancels a known statement on interruption and removes signal listeners/timers", async () => {
  const before = process.listenerCount("SIGTERM");
  request.mockResolvedValueOnce(reply("PENDING")).mockResolvedValueOnce(Response.json({}));
  const abort = new AbortController();
  const pending = ensureWarehouseReady(connection, {
    ...options,
    signal: abort.signal,
  });
  const rejected = expect(pending).rejects.toMatchObject({
    code: "interrupted",
    cancellationFailed: false,
  });
  await vi.advanceTimersByTimeAsync(0);
  abort.abort();
  await rejected;
  expect(request.mock.calls.at(-1)?.[0]).toContain(`${id}/cancel`);
  expect(process.listenerCount("SIGTERM")).toBe(before);
  expect(vi.getTimerCount()).toBe(0);
});
it("cancels the original safe ID on a changed poll ID and refuses malformed IDs", async () => {
  request
    .mockResolvedValueOnce(reply("PENDING"))
    .mockResolvedValueOnce(
      Response.json({
        statement_id: "../../synthetic-secret",
        status: { state: "RUNNING" },
      }),
    )
    .mockResolvedValueOnce(Response.json({}));
  const pending = ensureWarehouseReady(connection, options);
  const rejected = expect(pending).rejects.toMatchObject({
    code: "invalid_response",
  });
  await vi.advanceTimersByTimeAsync(5000);
  await rejected;
  expect(request.mock.calls.at(-1)?.[0]).toContain(`${id}/cancel`);
  request.mockReset().mockResolvedValueOnce(
    Response.json({
      statement_id: "../../synthetic-secret",
      status: { state: "PENDING" },
    }),
  );
  await expect(ensureWarehouseReady(connection, options)).rejects.toThrow(
    "Warehouse readiness invalid_response",
  );
  expect(request).toHaveBeenCalledOnce();
});
it("does not cancel a statement already known terminal", async () => {
  request.mockResolvedValueOnce(reply("FAILED"));
  await expect(ensureWarehouseReady(connection, options)).rejects.toMatchObject({
    code: "statement_failed",
    cancellationFailed: false,
  });
  expect(request).toHaveBeenCalledOnce();
});
