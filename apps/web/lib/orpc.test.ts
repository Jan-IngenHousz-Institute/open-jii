import { afterEach, describe, expect, it, vi } from "vitest";
import { PrefetchedQueries } from "~/components/server-prefetch/prefetched-queries";

import { orpcClient } from "./orpc";
import { createAnonymousServerOrpcClient, createOrpcClientWithCookie } from "./server-orpc";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("OpenAPI web transports", () => {
  it("uses the same detailed table response for browser and server with request-scoped cookies", async () => {
    const requests: Request[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      requests.push(new Request(input, init));
      return Promise.resolve(Response.json([], { headers: { "x-data-source": "store" } }));
    });
    for (const client of [
      orpcClient,
      createOrpcClientWithCookie("theme=light"),
      createAnonymousServerOrpcClient(),
    ]) {
      const result = await client.experiments.getExperimentTables({
        id: "sample",
      });
      expect(result).toMatchObject({
        body: [],
        headers: { "x-data-source": "store" },
      });
    }
    expect(requests.map((request) => request.headers.get("cookie"))).toEqual([
      null,
      "theme=light",
      null,
    ]);
    expect(requests[0]?.credentials).toBe("include");
    for (const request of requests) {
      expect(request.redirect).toBe("manual");
      expect(new URL(request.url).pathname).toBe("/api/v1/experiments/sample/tables");
    }
  });

  it("only omits TanStack's unused prefetch signal so Next can deduplicate metadata GETs", async () => {
    const stop = new AbortController();
    const requests: (AbortSignal | null | undefined)[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation((_input, init) => {
      requests.push(init?.signal);
      return Promise.resolve(Response.json({}));
    });
    const input = { id: "sample" };
    const load = createOrpcClientWithCookie("theme=light").experiments.getExperimentAccess;
    await load(input, { signal: stop.signal });
    await load(input);
    await PrefetchedQueries({
      queries: (utils) => [utils.experiments.getExperimentAccess.queryOptions({ input })],
      children: null,
    });

    expect(requests).toHaveLength(3);
    expect(requests[0]).toBe(stop.signal);
    expect(requests.slice(1)).toEqual([undefined, undefined]);
  });

  it.each([null, "<html>Sign in</html>"])("rejects a redirect before decoding %j", async (body) => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(
        new Response(body, {
          status: 302,
          headers: { "content-type": "text/html", location: "/login" },
        }),
      ),
    );
    await expect(
      createOrpcClientWithCookie("theme=light").experiments.getExperimentTables({ id: "sample" }),
    ).rejects.toThrow(/redirect/i);
  });

  it("rejects a browser's opaque manual redirect", async () => {
    const response = Object.defineProperties(new Response(), {
      status: { value: 0 },
      type: { value: "opaqueredirect" },
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(response);
    await expect(orpcClient.experiments.getExperimentTables({ id: "sample" })).rejects.toThrow(
      /redirect/i,
    );
  });

  it.each(["event: message\n", ""])(
    "reads table changes and passes cancellation to fetch (%j)",
    async (prefix) => {
      const stop = new AbortController();
      const aborted = vi.fn();
      vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
        const request = new Request(input, init);
        expect(new URL(request.url).pathname).toBe("/api/v1/experiments/sample/tables/changes");
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(prefix + 'data: {"type":"heartbeat"}\n\n'));
            request.signal.addEventListener("abort", () => {
              aborted();
              controller.error(new DOMException("Stopped", "AbortError"));
            });
          },
        });
        return Promise.resolve(
          new Response(stream, {
            headers: { "content-type": "text/event-stream" },
          }),
        );
      });
      const events = await orpcClient.experiments.watchExperimentTables(
        { id: "sample" },
        { signal: stop.signal },
      );
      expect(await events.next()).toMatchObject({
        value: { type: "heartbeat" },
      });
      stop.abort();
      expect(aborted).toHaveBeenCalledOnce();
      await expect(events.next()).rejects.toMatchObject({ name: "AbortError" });
    },
  );
});
