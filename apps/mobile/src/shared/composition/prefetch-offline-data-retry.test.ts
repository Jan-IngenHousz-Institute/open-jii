import { focusManager, onlineManager, QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { orpc } from "~/shared/api/orpc";

import { prefetchOfflineData } from "./prefetch-offline-data";

// The real oRPC client runs here with only fetch stubbed, so a gateway's HTML
// answer is classified in the shape the app receives it.
const { session, log } = vi.hoisted(() => ({
  session: { userId: undefined as string | undefined },
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock("~/features/auth/services/session-cache", () => ({
  getCachedSession: () => (session.userId ? { user: { id: session.userId } } : null),
}));
vi.mock("~/shared/observability/product-events", () => ({ trackProductEvent: vi.fn() }));
vi.mock("~/shared/observability/logger", () => ({ createLogger: () => log }));

const WORKBOOK = "11111111-1111-4111-8111-111111111111";
const VERSION = "22222222-2222-4222-8222-222222222222";
const OTHER_VERSION = "33333333-3333-4333-8333-333333333333";
const SECOND = 1_000;

type Answer = () => Promise<Response>;
type Endpoint = "profile" | "list" | "version";

const json =
  (body: unknown, status = 200): Answer =>
  () =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      }),
    );
const refused = (status: number) => json({ code: "ERROR", message: "refused" }, status);
const gatewayTimeout: Answer = () =>
  Promise.resolve(
    new Response("<html>504</html>", { status: 504, headers: { "content-type": "text/html" } }),
  );
const noConnection: Answer = () => Promise.reject(new TypeError("Network request failed"));

const pinned = { id: "experiment-1", workbookId: WORKBOOK, workbookVersionId: VERSION };
const listOf = (...experiments: object[]) => json({ view: "experiment", data: experiments });

const answers: Record<Endpoint, ReturnType<typeof vi.fn<Answer>>> = {
  profile: vi.fn<Answer>(),
  list: vi.fn<Answer>(),
  version: vi.fn<Answer>(),
};

let client: QueryClient;

const download = () => prefetchOfflineData(client, "user-1");
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const cachedVersion = (versionId = VERSION) =>
  client.getQueryData(
    orpc.workbooks.getWorkbookVersion.queryKey({ input: { id: WORKBOOK, versionId } }),
  );

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.clearAllMocks();
  vi.stubGlobal("fetch", (request: Request) => {
    const { pathname } = new URL(request.url);
    if (pathname.includes("/users/")) return answers.profile();
    if (pathname.includes("/workbooks/")) return answers.version();
    return answers.list();
  });
  answers.profile.mockReset().mockImplementation(json({ userId: "user-1" }));
  answers.list.mockReset().mockImplementation(listOf(pinned));
  answers.version.mockReset().mockImplementation(json({ id: VERSION }));
  session.userId = "user-1";
  onlineManager.setOnline(true);
  focusManager.setFocused(true);
  client = new QueryClient();
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("retrying an offline download", () => {
  it("finishes after two gateway timeouts while the phone stays online", async () => {
    answers.list.mockImplementationOnce(gatewayTimeout).mockImplementationOnce(gatewayTimeout);

    await download();
    expect(cachedVersion()).toBeUndefined();

    await wait(30 * SECOND);
    expect(answers.list).toHaveBeenCalledTimes(2);

    await wait(59 * SECOND);
    expect(answers.list).toHaveBeenCalledTimes(2);

    await wait(1 * SECOND);
    expect(cachedVersion()).toEqual({ id: VERSION });
    expect(log.warn).toHaveBeenCalledTimes(2);
    expect(log.error).not.toHaveBeenCalled();

    await wait(3_600 * SECOND);
    expect(answers.list).toHaveBeenCalledTimes(3);
  });

  it("waits at most five minutes between tries", async () => {
    answers.list.mockImplementation(noConnection);

    await download();
    for (const seconds of [30, 60, 120, 240, 300, 300]) {
      const tries = answers.list.mock.calls.length;
      await wait(seconds * SECOND - 1);
      expect(answers.list).toHaveBeenCalledTimes(tries);
      await wait(1);
      expect(answers.list).toHaveBeenCalledTimes(tries + 1);
    }
  });

  it("downloads only the versions that are missing", async () => {
    const other = { ...pinned, id: "experiment-2", workbookVersionId: OTHER_VERSION };
    answers.list.mockImplementation(listOf(pinned, other));
    answers.version
      .mockImplementationOnce(json({ id: VERSION }))
      .mockImplementationOnce(gatewayTimeout)
      .mockImplementationOnce(json({ id: OTHER_VERSION }));

    await download();
    expect(answers.version).toHaveBeenCalledTimes(2);

    await wait(30 * SECOND);
    expect(answers.version).toHaveBeenCalledTimes(3);
    expect(cachedVersion(OTHER_VERSION)).toEqual({ id: OTHER_VERSION });
  });

  it("retries a profile that failed to download", async () => {
    answers.profile.mockImplementationOnce(gatewayTimeout);

    await download();
    await wait(30 * SECOND);

    expect(answers.profile).toHaveBeenCalledTimes(2);
  });

  it.each([408, 429, 500, 503])("retries after a %i", async (status) => {
    answers.version.mockImplementationOnce(refused(status));

    await download();
    await wait(30 * SECOND);

    expect(cachedVersion()).toEqual({ id: VERSION });
  });

  it.each([
    ["a list the account may not read", () => answers.list.mockImplementation(refused(403))],
    ["a version that is gone", () => answers.version.mockImplementation(refused(404))],
    [
      "an experiment without a workbook version",
      () => answers.list.mockImplementation(listOf({ id: "experiment-1" })),
    ],
    [
      "the profile of an account that has not finished registration",
      () => answers.profile.mockImplementation(refused(404)),
    ],
  ])("does not retry %s", async (_name, arrange) => {
    arrange();

    await download();
    await wait(3_600 * SECOND);

    expect(answers.list).toHaveBeenCalledOnce();
  });

  it.each([
    ["the account signs out", () => (session.userId = undefined)],
    ["another account signs in", () => (session.userId = "user-2")],
    ["the phone goes offline", () => onlineManager.setOnline(false)],
    ["the app goes to the background", () => focusManager.setFocused(false)],
  ])("does not retry when %s during the wait", async (_name, change) => {
    answers.list.mockImplementation(gatewayTimeout);

    await download();
    change();
    await wait(3_600 * SECOND);

    expect(answers.list).toHaveBeenCalledOnce();
  });

  it("does not retry when the account signs out during the download", async () => {
    answers.list.mockImplementation(() => {
      session.userId = undefined;
      return noConnection();
    });

    await download();
    await wait(3_600 * SECOND);

    expect(answers.list).toHaveBeenCalledOnce();
  });

  it("waits for the session when a login could not look it up in time", async () => {
    session.userId = undefined;
    answers.list.mockImplementationOnce(gatewayTimeout);

    await prefetchOfflineData(client, undefined);
    await wait(60 * SECOND);
    expect(answers.list).toHaveBeenCalledOnce();

    session.userId = "user-1";
    await wait(30 * SECOND);

    expect(cachedVersion()).toEqual({ id: VERSION });
    expect(answers.profile).toHaveBeenCalledOnce();
  });

  it("downloads on reconnect when a run failed shortly after a complete one", async () => {
    await download();
    answers.list.mockImplementationOnce(gatewayTimeout);
    await download();

    onlineManager.setOnline(false);
    await wait(30 * SECOND);
    onlineManager.setOnline(true);
    await prefetchOfflineData(client, "user-1", { throttle: true });

    expect(answers.list).toHaveBeenCalledTimes(3);
  });

  it("replaces the pending retry when the app starts a download itself", async () => {
    answers.list.mockImplementationOnce(gatewayTimeout);

    await download();
    await wait(10 * SECOND);
    await download();
    await wait(3_600 * SECOND);

    expect(answers.list).toHaveBeenCalledTimes(2);
  });
});
