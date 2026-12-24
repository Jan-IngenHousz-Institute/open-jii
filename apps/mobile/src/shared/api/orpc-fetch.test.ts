import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  experimentDirectoryQuery,
  organizationDirectoryQuery,
} from "~/shared/api/directory-queries";
import { lists } from "~/shared/api/list-queries";
import { orpc } from "~/shared/api/orpc";
import { configureAuthRefresh, orpcFetch } from "~/shared/api/orpc-fetch";
import { deferred } from "~/shared/testing/deferred";

const mockFetch = vi.fn();
const mockRefreshSession = vi.fn();
const mockSignOut = vi.fn();
const mockHasCachedSession = vi.fn<() => boolean>();
const SESSION = "better-auth.dev.session_token=cookie";
const NEW_SESSION = "better-auth.dev.session_token=new-session";
const mockGetCookie = vi.fn<() => Promise<string | null | undefined>>(() =>
  Promise.resolve(SESSION),
);

vi.stubGlobal("fetch", mockFetch);

function makeRequest() {
  return new Request("https://api.test/v1/x", { method: "GET" });
}

// Like fetch, rejects a request whose signal is already aborted and never settles otherwise.
function rejectIfAborted(_req: Request, init: { signal: AbortSignal }) {
  return init.signal.aborted
    ? Promise.reject(new DOMException("aborted", "AbortError"))
    : new Promise(() => undefined);
}

describe("orpcFetch", () => {
  beforeEach(() => {
    mockFetch.mockReset();
    mockRefreshSession.mockReset();
    mockSignOut.mockReset();
    mockGetCookie.mockReset();
    mockGetCookie.mockResolvedValue(SESSION);
    mockHasCachedSession.mockReset();
    mockHasCachedSession.mockReturnValue(false);
    // Inject the auth seam the way shared/composition/auth-wiring does at boot.
    configureAuthRefresh({
      getCookie: mockGetCookie,
      hasCachedSession: mockHasCachedSession,
      refreshSession: mockRefreshSession,
      signOut: mockSignOut,
    });
  });

  it("sends Discover searches through the shared endpoint with the session and page", async () => {
    const data = {
      items: [],
      page: 1,
      pageSize: 20,
      totalCount: 0,
      totalPages: 0,
      activityAvailable: true,
    };
    mockFetch.mockImplementationOnce((request: Request, init: RequestInit) => {
      const url = new URL(request.url);
      expect(url.pathname).toBe("/api/v1/search");
      expect(Object.fromEntries(url.searchParams)).toEqual({
        view: "experiment",
        query: "leaf",
        page: "1",
        pageSize: "20",
        scope: "all",
      });
      expect(new Headers(init.headers).get("Cookie")).toBe(SESSION);
      return Promise.resolve(Response.json({ view: "experiment", data }));
    });
    const cache = new QueryClient();
    const query = experimentDirectoryQuery("a", "leaf");
    const result = await cache.fetchInfiniteQuery(query);
    expect(result.pages).toEqual([data]);
    await cache.invalidateQueries({ queryKey: orpc.experiments.listExperiments.key() });
    expect(cache.getQueryState(query.queryKey)?.isInvalidated).toBe(true);
  });

  it("browses organizations without a query and caches the unwrapped directory for Home", async () => {
    const data = { organizations: [] };
    mockFetch.mockImplementationOnce((request: Request) => {
      const url = new URL(request.url);
      expect(url.pathname).toBe("/api/v1/search");
      expect(Object.fromEntries(url.searchParams)).toEqual({ view: "organization", scope: "all" });
      return Promise.resolve(Response.json({ view: "organization", data }));
    });
    const cache = new QueryClient();
    await cache.fetchQuery(organizationDirectoryQuery("a"));
    const key = [
      ...orpc.organizations.listOrganizations.queryKey({ input: { scope: "all" } }),
      { principal: "a" },
    ];
    expect(cache.getQueryData(key)).toEqual(data);
  });

  it("keeps the saved experiment array and measurement protocols on their original keys", async () => {
    const cache = new QueryClient();
    const saved = lists.experiments.listExperiments.queryOptions({ input: { scope: "related" } });
    expect(saved.queryKey).toEqual([
      ["experiments", "listExperiments"],
      { input: { scope: "related" }, type: "query" },
    ]);
    const data = [{ id: "saved" }];
    mockFetch
      .mockResolvedValueOnce(Response.json({ view: "experiment", data }))
      .mockResolvedValueOnce(Response.json({ view: "protocol", data: [] }));
    await cache.fetchQuery(saved);
    expect(cache.getQueryData(saved.queryKey)).toEqual(data);
    await cache.fetchQuery(lists.protocols.listProtocols.queryOptions({ input: {} }));
    expect(
      mockFetch.mock.calls.map(([r]) => {
        const url = new URL((r as Request).url);
        return [url.pathname, Object.fromEntries(url.searchParams)];
      }),
    ).toEqual([
      ["/api/v1/search", { view: "experiment", scope: "related" }],
      ["/api/v1/search", { view: "protocol" }],
    ]);
  });

  it("loads measurement protocols on a server that requires a keyword", async () => {
    mockFetch
      .mockResolvedValueOnce(new Response(null, { status: 400 }))
      .mockResolvedValueOnce(Response.json([]));
    await expect(lists.protocols.listProtocols.call({})).resolves.toEqual([]);
    const request = mockFetch.mock.calls[1][0] as Request;
    expect(new URL(request.url).pathname).toBe("/api/v1/protocols");
  });

  it.each([
    { search: undefined, failure: new Response(null, { status: 400 }) },
    { search: "leaf", failure: Response.json({ results: [] }) },
    { search: "x".repeat(201), failure: new Response(null, { status: 400 }) },
  ])("opens Discover on an older API for search $search", async ({ search, failure }) => {
    const data = { items: [], page: 1, totalPages: 1, totalCount: 0 };
    mockFetch
      .mockResolvedValueOnce(failure)
      .mockImplementationOnce((request: Request, init: RequestInit) => {
        const url = new URL(request.url);
        expect(url.pathname).toBe("/api/v1/experiments");
        expect(url.searchParams.get("search")).toBe(search ?? null);
        expect(url.searchParams.get("page")).toBe("1");
        expect(new Headers(init.headers).get("Cookie")).toBe(SESSION);
        return Promise.resolve(Response.json(data));
      });
    const result = await new QueryClient().fetchInfiniteQuery(
      experimentDirectoryQuery("a", search),
    );
    expect(result.pages).toEqual([data]);
  });

  it("checks Home membership on the original route when the API requires a keyword", async () => {
    const data = { organizations: [{ membershipStatus: "member" }] };
    mockFetch
      .mockResolvedValueOnce(new Response(null, { status: 400 }))
      .mockImplementationOnce((request: Request) => {
        const url = new URL(request.url);
        expect(url.pathname).toBe("/api/v1/organizations");
        expect(Object.fromEntries(url.searchParams)).toEqual({ scope: "related" });
        return Promise.resolve(Response.json(data));
      });
    expect(
      await new QueryClient().fetchQuery(organizationDirectoryQuery("a", { scope: "related" })),
    ).toEqual(data);
  });

  it.each([400, 403, 500])("does not retry a rejected keyword search (%i)", async (status) => {
    mockFetch.mockResolvedValueOnce(new Response(null, { status }));
    await expect(
      new QueryClient().fetchQuery(organizationDirectoryQuery("a", { search: "leaf" })),
    ).rejects.toMatchObject({ status });
    expect(mockFetch).toHaveBeenCalledOnce();
  });

  it("keeps Home membership private after a terminal 401 while the next account loads", async () => {
    const cache = new QueryClient();
    const related = (id: string) => organizationDirectoryQuery(id, { scope: "related" });
    const data = { organizations: [{ membershipStatus: "member" }] };
    const pending = deferred<Response>();
    mockFetch
      .mockResolvedValueOnce(Response.json({ view: "organization", data }))
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockReturnValueOnce(pending.promise);
    await cache.fetchQuery(related("a"));
    await expect(cache.fetchQuery(related("a"))).rejects.toMatchObject({ status: 401 });
    expect(mockSignOut).toHaveBeenCalledOnce();
    mockGetCookie.mockResolvedValue(NEW_SESSION);
    const next = cache.fetchQuery(related("b"));
    expect(cache.getQueryData(related("a").queryKey)).toEqual(data);
    expect(cache.getQueryData(related("b").queryKey)).toBeUndefined();
    pending.resolve(Response.json({ view: "organization", data: { organizations: [] } }));
    expect(await next).toEqual({ organizations: [] });
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });

  it("passes through a 200 response without touching auth", async () => {
    mockFetch.mockResolvedValueOnce(new Response(null, { status: 200 }));

    const result = await orpcFetch(makeRequest(), undefined);

    expect(result.status).toBe(200);
    expect(mockRefreshSession).not.toHaveBeenCalled();
    expect(mockSignOut).not.toHaveBeenCalled();
  });

  it("retries the request after a successful silent refresh on 401", async () => {
    mockFetch
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    mockRefreshSession.mockResolvedValueOnce(true);

    const result = await orpcFetch(makeRequest(), undefined);

    expect(result.status).toBe(200);
    expect(mockRefreshSession).toHaveBeenCalledTimes(1);
    expect(mockFetch).toHaveBeenCalledTimes(2);
    for (const [, init] of mockFetch.mock.calls) expect(init).toMatchObject({ redirect: "manual" });
    expect(mockSignOut).not.toHaveBeenCalled();
  });

  it("sends the refreshed cookie when retrying an authenticated request", async () => {
    const refreshed = `${SESSION}; better-auth.dev.session_data=fresh`;
    mockFetch
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    mockRefreshSession.mockImplementationOnce(() => {
      mockGetCookie.mockResolvedValue(refreshed);
      return Promise.resolve(true);
    });

    await orpcFetch(makeRequest(), undefined);

    const originalHeaders: Headers = mockFetch.mock.calls[0][1].headers;
    const retryHeaders: Headers = mockFetch.mock.calls[1][1].headers;
    expect(originalHeaders.get("Cookie")).toBe(SESSION);
    expect(retryHeaders.get("Cookie")).toBe(refreshed);
  });

  it("retries with the same cookie read it checked against the sent token", async () => {
    mockFetch
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    mockRefreshSession.mockResolvedValueOnce(true);
    // The first send, the pre-refresh check and the post-refresh read see this session;
    // any later read sees another user's.
    mockGetCookie
      .mockResolvedValueOnce(SESSION)
      .mockResolvedValueOnce(SESSION)
      .mockResolvedValueOnce(SESSION)
      .mockResolvedValue(NEW_SESSION);

    await orpcFetch(makeRequest(), undefined);

    expect(mockFetch).toHaveBeenCalledTimes(2);
    const retryHeaders: Headers = mockFetch.mock.calls[1][1].headers;
    expect(retryHeaders.get("Cookie")).toBe(SESSION);
  });

  it("leaves a newer session alone when a request sent with an older token returns 401", async () => {
    mockFetch.mockImplementationOnce(() => {
      mockGetCookie.mockResolvedValue(NEW_SESSION);
      return Promise.resolve(new Response(null, { status: 401 }));
    });

    const result = await orpcFetch(makeRequest(), undefined);

    expect(result.status).toBe(401);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockRefreshSession).not.toHaveBeenCalled();
    expect(mockSignOut).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    "neither resends nor signs out when the session changes during a refresh that returns %s",
    async (refreshed) => {
      mockFetch.mockResolvedValue(new Response(null, { status: 401 }));
      mockRefreshSession.mockImplementationOnce(() => {
        mockGetCookie.mockResolvedValue(NEW_SESSION);
        return Promise.resolve(refreshed);
      });

      const result = await orpcFetch(makeRequest(), undefined);

      expect(result.status).toBe(401);
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockSignOut).not.toHaveBeenCalled();
    },
  );

  it("signs out when the refresh succeeds but the retry is still 401", async () => {
    mockFetch.mockResolvedValue(new Response(null, { status: 401 }));
    mockRefreshSession.mockResolvedValueOnce(true);

    const result = await orpcFetch(makeRequest(), undefined);

    expect(result.status).toBe(401);
    expect(mockSignOut).toHaveBeenCalledTimes(1);
  });

  it("signs out without retrying when the refresh fails", async () => {
    mockFetch.mockResolvedValueOnce(new Response(null, { status: 401 }));
    mockRefreshSession.mockResolvedValueOnce(false);

    const result = await orpcFetch(makeRequest(), undefined);

    expect(result.status).toBe(401);
    expect(mockRefreshSession).toHaveBeenCalledTimes(1);
    expect(mockFetch).toHaveBeenCalledTimes(1); // no retry when refresh fails
    expect(mockSignOut).toHaveBeenCalledTimes(1);
  });

  it.each([undefined, null, "", "better-auth.dev.oauth_state=pending"])(
    "does not refresh or sign out on 401 when the request had cookie %j",
    async (cookie) => {
      mockGetCookie.mockResolvedValue(cookie);
      mockFetch.mockResolvedValueOnce(new Response(null, { status: 401 }));

      const result = await orpcFetch(makeRequest(), undefined);

      expect(result.status).toBe(401);
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockRefreshSession).not.toHaveBeenCalled();
      expect(mockSignOut).not.toHaveBeenCalled();
    },
  );

  it("signs out a cached session whose cookie has expired, without refreshing", async () => {
    mockGetCookie.mockResolvedValue("");
    mockHasCachedSession.mockReturnValue(true);
    mockFetch.mockResolvedValueOnce(new Response(null, { status: 401 }));

    const result = await orpcFetch(makeRequest(), undefined);

    expect(result.status).toBe(401);
    expect(mockRefreshSession).not.toHaveBeenCalled();
    expect(mockSignOut).toHaveBeenCalledTimes(1);
  });

  it.each([200, 401])(
    "resends once under a session that appeared after an anonymous request, which returns %i",
    async (status) => {
      mockGetCookie.mockResolvedValue("");
      mockHasCachedSession.mockReturnValue(true);
      mockFetch
        .mockImplementationOnce(() => {
          mockGetCookie.mockResolvedValue(NEW_SESSION);
          return Promise.resolve(new Response(null, { status: 401 }));
        })
        .mockResolvedValueOnce(new Response(null, { status }));

      const result = await orpcFetch(makeRequest(), undefined);

      expect(result.status).toBe(status);
      expect(mockFetch).toHaveBeenCalledTimes(2);
      const firstHeaders: Headers = mockFetch.mock.calls[0][1].headers;
      const retryHeaders: Headers = mockFetch.mock.calls[1][1].headers;
      expect(firstHeaders.get("Cookie")).toBeNull();
      expect(retryHeaders.get("Cookie")).toBe(NEW_SESSION);
      expect(mockRefreshSession).not.toHaveBeenCalled();
      expect(mockSignOut).not.toHaveBeenCalled();
    },
  );

  it.each(["POST", "PUT", "PATCH", "DELETE"])(
    "returns a %s 401 untouched when a session appeared after it was sent",
    async (method) => {
      mockGetCookie.mockResolvedValue("");
      mockHasCachedSession.mockReturnValue(true);
      mockFetch.mockImplementationOnce(() => {
        mockGetCookie.mockResolvedValue(NEW_SESSION);
        return Promise.resolve(new Response(null, { status: 401 }));
      });
      const request = new Request("https://api.test/v1/x", {
        method,
        body: JSON.stringify({ message: "User A requests membership" }),
      });

      const result = await orpcFetch(request, undefined);

      expect(result.status).toBe(401);
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockRefreshSession).not.toHaveBeenCalled();
      expect(mockSignOut).not.toHaveBeenCalled();
    },
  );

  it("attaches the Cookie header when a session cookie is present", async () => {
    mockFetch.mockResolvedValueOnce(new Response(null, { status: 200 }));
    mockGetCookie.mockResolvedValue("better-auth.dev.session_token=abc");

    await orpcFetch(makeRequest(), undefined);

    const sentInit = mockFetch.mock.calls[0][1] as { headers: Headers };
    expect(sentInit.headers.get("Cookie")).toBe("better-auth.dev.session_token=abc");
  });

  it("omits the Cookie header when getCookie returns empty", async () => {
    mockFetch.mockResolvedValueOnce(new Response(null, { status: 200 }));
    mockGetCookie.mockResolvedValue("");

    await orpcFetch(makeRequest(), undefined);

    const sentInit = mockFetch.mock.calls[0][1] as { headers: Headers };
    expect(sentInit.headers.get("Cookie")).toBeNull();
  });

  it("aborts the underlying fetch when the upstream signal aborts", async () => {
    const upstream = new AbortController();
    mockFetch.mockImplementation((_req: Request, init: { signal: AbortSignal }) => {
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        );
      });
    });

    const p = orpcFetch(makeRequest(), { signal: upstream.signal });
    await vi.waitFor(() => expect(mockFetch).toHaveBeenCalled());
    upstream.abort();

    await expect(p).rejects.toThrow();
  });

  it("rejects a cancelled request without waiting for the session cookie read", async () => {
    const upstream = new AbortController();
    const cookie = deferred<string>();
    mockGetCookie.mockReturnValue(cookie.promise);
    mockFetch.mockImplementation(rejectIfAborted);

    const pending = orpcFetch(makeRequest(), { signal: upstream.signal });
    upstream.abort();

    await expect(pending).rejects.toThrow("aborted");
    const sentHeaders: Headers = mockFetch.mock.calls[0][1].headers;
    expect(sentHeaders.get("Cookie")).toBeNull();
    cookie.resolve(SESSION);
  });

  it("times out a session cookie read that never settles", async () => {
    vi.useFakeTimers();
    try {
      mockGetCookie.mockReturnValue(new Promise(() => undefined));
      mockFetch.mockImplementation(rejectIfAborted);

      const settled = orpcFetch(makeRequest(), undefined).catch((e: unknown) => e);
      await vi.advanceTimersByTimeAsync(10_000);

      expect(await settled).toBeInstanceOf(DOMException);
    } finally {
      vi.useRealTimers();
    }
  });

  it("aborts a hung fetch via its internal timeout", async () => {
    vi.useFakeTimers();
    try {
      mockFetch.mockImplementation((_req: Request, init: { signal: AbortSignal }) => {
        return new Promise((_resolve, reject) => {
          init.signal.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        });
      });

      const p = orpcFetch(makeRequest(), undefined);
      const settled = p.catch((e: unknown) => e);
      await vi.advanceTimersByTimeAsync(10_000);
      const err = await settled;
      expect((err as Error)?.name).toBe("AbortError");
    } finally {
      vi.useRealTimers();
    }
  });

  it("waits longer than the general limit only for a request that brings its own", async () => {
    vi.useFakeTimers();
    try {
      const signals: AbortSignal[] = [];
      mockFetch.mockImplementation((_req: Request, init: { signal: AbortSignal }) => {
        signals.push(init.signal);
        return new Promise(() => undefined);
      });
      void orpcFetch(makeRequest(), undefined, 60_000);
      void orpcFetch(makeRequest(), undefined);

      await vi.advanceTimersByTimeAsync(10_000);
      expect(signals.map((signal) => signal.aborted)).toEqual([false, true]);

      await vi.advanceTimersByTimeAsync(50_000);
      expect(signals.map((signal) => signal.aborted)).toEqual([true, true]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not abort a request that resolves within the timeout", async () => {
    vi.useFakeTimers();
    try {
      mockFetch.mockResolvedValueOnce(new Response(null, { status: 200 }));

      const result = await orpcFetch(makeRequest(), undefined);

      expect(result.status).toBe(200);
      await vi.advanceTimersByTimeAsync(15_000);
      expect(mockSignOut).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
