import { afterEach, expect, it, vi } from "vitest";

import { orpcClient } from "./orpc";

vi.mock("~/shared/stores/environment-store", () => ({
  getEnvVar: () => "https://example.invalid",
}));

afterEach(() => {
  vi.restoreAllMocks();
});

it("sends a contract mutation through the mobile fetch wrapper", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const request = new Request(input, init);
    expect(request.method).toBe("POST");
    expect(init?.redirect).toBe("manual");
    expect(request.url).toBe("https://example.invalid/api/v1/transfer-requests");
    expect(await request.json()).toEqual({
      projectIdOld: "123",
      projectUrlOld: "https://example.invalid/123",
    });
    return Response.json({ requestId: "created" }, { status: 201 });
  });
  const result = await orpcClient.experiments.createTransferRequest({
    projectIdOld: "123",
    projectUrlOld: "https://example.invalid/123",
  });
  expect(result).toEqual({ requestId: "created" });
});

it("propagates cancellation through the link and the mobile timeout controller", async () => {
  const stop = new AbortController();
  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const request = new Request(input, init);
    stop.abort();
    expect(request.signal.aborted).toBe(true);
    return Promise.reject(new DOMException("Stopped", "AbortError"));
  });
  await expect(
    orpcClient.experiments.getExperimentTables({ id: "sample" }, { signal: stop.signal }),
  ).rejects.toMatchObject({ name: "AbortError" });
});

it("gives a call the time limit its caller names", async () => {
  vi.useFakeTimers();
  try {
    let signal: AbortSignal | null | undefined;
    vi.spyOn(globalThis, "fetch").mockImplementation((_input, init) => {
      signal = init?.signal;
      return new Promise(() => undefined);
    });
    void orpcClient.experiments
      .getExperimentTables({ id: "sample" }, { context: { timeoutMs: 60_000 } })
      .catch(() => undefined);

    await vi.advanceTimersByTimeAsync(59_000);
    expect(signal?.aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(signal?.aborted).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});

it("rejects a redirect if the native transport exposes it", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(null, { status: 307, headers: { location: "/login" } }),
  );
  await expect(orpcClient.experiments.getExperimentTables({ id: "sample" })).rejects.toThrow(
    /redirect/i,
  );
});
