// @vitest-environment happy-dom
import type { CaptureResult, PostHogConfig } from "posthog-js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { CONSENT_COOKIE, consentCookie, readConsent } from "../core/models/analytics-consent.ts";
import { analyticsPage, sanitizeAnalyticsEvent } from "../core/models/analytics-events.ts";
import { AnalyticsClient } from "./analytics-client.ts";
import type { AnalyticsSDK } from "./analytics-client.ts";

const fixtureId = "c7e4c657-7071-4a89-b33c-ce63cd96c668";
let disconnect: (() => void) | undefined;
beforeEach(() => {
  document.cookie = `${CONSENT_COOKIE}=; Max-Age=0; Path=/`;
  window.localStorage.clear();
  window.sessionStorage.clear();
});
afterEach(() => {
  disconnect?.();
  disconnect = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setup(key = "phc_fixture") {
  const sdk = {
    capture: vi.fn(),
    identify: vi.fn(),
    reset: vi.fn(),
    set_config: vi.fn(),
    opt_out_capturing: vi.fn(),
    shutdown: vi.fn().mockResolvedValue(undefined),
  } satisfies AnalyticsSDK;
  const loader = vi.fn(
    async (_key: string, _config: Partial<PostHogConfig>, allowed: () => boolean) =>
      allowed() ? sdk : undefined,
  );
  const client = new AnalyticsClient(key, loader);
  disconnect = client.connect();
  return { client, sdk, loader };
}

it("does not load, write consent or analytics storage, or capture before opt-in", async () => {
  const fetch = vi.spyOn(window, "fetch");
  const localWrite = vi.spyOn(Storage.prototype, "setItem");
  const { client, sdk, loader } = setup();
  client.setUser("internal-user-id");
  client.setPage("/requests?email=private@example.org");
  client.capture("checkout", { quantity: 2 });
  await client.start();
  expect(loader).not.toHaveBeenCalled();
  expect(sdk.capture).not.toHaveBeenCalled();
  expect(document.cookie).toBe("");
  expect(localWrite).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  client.choose(false);
  await client.start();
  expect(loader).not.toHaveBeenCalled();
  expect(readConsent(document.cookie)).toBe("declined");
});

it("an unset token disables consent choices and the SDK even with an old acceptance", async () => {
  document.cookie = consentCookie(true, false);
  const { client, loader } = setup("");
  client.choose(false);
  await client.start();
  expect(loader).not.toHaveBeenCalled();
  expect(readConsent(document.cookie)).toBe("accepted");
});

it("captures only after consent and stops, resets identity and aborts requests on withdrawal", async () => {
  const { client, sdk, loader } = setup();
  client.setUser("internal-user-id");
  client.choose(true);
  await client.start();
  expect(loader).toHaveBeenCalledTimes(1);
  expect(loader.mock.calls[0][1].bootstrap).toEqual({
    distinctID: "internal-user-id",
    isIdentifiedID: true,
  });
  client.capture("checkout", { quantity: 2 });
  expect(sdk.capture).toHaveBeenLastCalledWith("checkout", { quantity: 2 });
  const config = loader.mock.calls[0][1];
  expect(config).toMatchObject({
    persistence: "memory",
    disable_persistence: true,
    advanced_disable_flags: true,
    disable_session_recording: true,
    capture_pageview: false,
    autocapture: false,
    disable_external_dependency_loading: true,
  });
  client.choose(false);
  const calls = sdk.capture.mock.calls.length;
  client.capture("checkout", { quantity: 3 });
  expect(sdk.capture).toHaveBeenCalledTimes(calls);
  expect(sdk.reset).toHaveBeenCalledWith(true);
  expect(sdk.opt_out_capturing).toHaveBeenCalled();
  expect(sdk.set_config).toHaveBeenCalledWith({ capture_exceptions: false });
  expect(sdk.shutdown).toHaveBeenCalled();
  expect(config.fetch_options).toMatchObject({
    signal: expect.objectContaining({ aborted: true }),
  });
  const beforeSend = config.before_send;
  if (typeof beforeSend !== "function") throw new Error("Missing privacy filter");
  expect(
    beforeSend({
      uuid: fixtureId,
      event: "$pageview",
      properties: { token: "phc_fixture", distinct_id: fixtureId },
    }),
  ).toBeNull();
  expect(readConsent(document.cookie)).toBe("declined");
  expect(window.localStorage.length + window.sessionStorage.length).toBe(0);
});

it("rechecks consent after lazy loading and never initializes a withdrawn import", async () => {
  let release: (() => void) | undefined;
  const init = vi.fn();
  const loader = vi.fn(
    async (_key: string, _config: Partial<PostHogConfig>, allowed: () => boolean) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      if (allowed()) init();
      return undefined;
    },
  );
  const client = new AnalyticsClient("phc_fixture", loader);
  client.choose(true);
  const pending = client.start();
  client.choose(false);
  release?.();
  await pending;
  expect(init).not.toHaveBeenCalled();
});

it("forgets previous identity on logout and rejects email as an identity", async () => {
  const { client, sdk } = setup();
  client.choose(true);
  await client.start();
  client.setUser("internal-user-id");
  client.setUser(null);
  expect(sdk.reset).toHaveBeenCalledWith(true);
  client.setUser("private@example.org");
  expect(sdk.identify).toHaveBeenCalledTimes(1);
});

it("only captures allowlisted data-attr clicks and ignores DOM text and inputs", async () => {
  const { client, sdk } = setup();
  client.choose(true);
  await client.start();
  const host = document.createElement("div");
  host.innerHTML =
    '<button data-attr="checkout"><span>private@example.org</span></button><button data-attr="private@example.org">Secret</button><input data-attr="checkout" value="Secret">';
  document.body.append(host);
  host.querySelector("span")?.click();
  host.querySelectorAll("button")[1].click();
  host.querySelector("input")?.click();
  expect(sdk.capture.mock.calls.filter(([event]) => event === "ui_clicked")).toEqual([
    ["ui_clicked", { action: "checkout" }],
  ]);
  host.remove();
});

it.each(["/assets/AMB-0001?holder=private@example.org#secret", "/assets/private@example.org"])(
  "removes identifiers and query text from page %s",
  (path) => {
    expect(analyticsPage(path)).toBe("/assets/:tag");
  },
);

it("rebuilds event payloads without automatic PII, person properties or arbitrary properties", () => {
  const event: CaptureResult = {
    uuid: fixtureId,
    event: "request_created",
    $set: { email: "private@example.org" },
    $set_once: { $initial_current_url: "https://example.org/?token=secret" },
    properties: {
      token: "phc_fixture",
      distinct_id: fixtureId,
      request_id: fixtureId,
      quantity: 3,
      notes: "Secret",
      $current_url: "https://example.org/?q=private@example.org",
      $referrer: "https://private.example.org",
      $elements: [{ text: "Secret" }],
      $set: { name: "Secret" },
    },
  };
  const sanitized = sanitizeAnalyticsEvent(event, "/requests?q=secret");
  expect(sanitized).toEqual({
    uuid: fixtureId,
    event: "request_created",
    timestamp: undefined,
    properties: {
      token: "phc_fixture",
      distinct_id: fixtureId,
      request_id: fixtureId,
      quantity: 3,
      page: "/requests",
      $ip: null,
      $geoip_disable: true,
    },
  });
  expect(sanitizeAnalyticsEvent({ ...event, event: "$feature_flag_called" }, "/")).toBeNull();
  expect(
    sanitizeAnalyticsEvent(
      { ...event, properties: { ...event.properties, quantity: "Secret" } },
      "/",
    ),
  ).toBeNull();
});

it("strips exception messages, stack URLs and custom exception types", () => {
  const event = sanitizeAnalyticsEvent(
    {
      uuid: fixtureId,
      event: "$exception",
      properties: {
        token: "phc_fixture",
        distinct_id: fixtureId,
        $exception_list: [
          {
            type: "TypeError",
            value: "private@example.org",
            stacktrace: { frames: [{ filename: "https://host/?secret=1" }] },
          },
          { type: "Secret" },
        ],
      },
    },
    "/login?code=secret",
  );
  expect(event?.properties.$exception_list).toEqual([
    { type: "TypeError", value: "Exception message removed for privacy" },
    { type: "Error", value: "Exception message removed for privacy" },
  ]);
  expect(JSON.stringify(event)).not.toMatch(/private|https:|secret|Secret/);
});

it("the actual bundled SDK sends sanitized events and retains only the choice cookie", async () => {
  vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue(
    "Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36",
  );
  vi.stubGlobal("navigator", window.navigator);
  const sent: { url: string; options?: RequestInit }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, options) => {
    sent.push({
      url: typeof input === "string" ? input : "href" in input ? input.href : input.url,
      options,
    });
    return Response.json({ status: 1 });
  });
  // Happy DOM is detected as an automated browser. Disable just that filter
  // for this transport test; browser verification uses the shipped config.
  const client = new AnalyticsClient("phc_local_fixture", async (key, config, allowed) => {
    const [{ PostHog }] = await Promise.all([
      import("posthog-js/no-external"),
      import("posthog-js/dist/exception-autocapture"),
    ]);
    if (!allowed()) return undefined;
    const instance = new PostHog();
    instance.init(key, { ...config, opt_out_useragent_filter: true });
    return instance;
  });
  disconnect = client.connect();
  expect(sent).toHaveLength(0);
  client.setPage("/assets/AMB-0001?email=private@example.org");
  client.setUser("internal-user-id");
  client.choose(true);
  await client.start();
  client.capture("request_created", { request_id: fixtureId, quantity: 2 });
  await vi.waitFor(() => expect(sent.length).toBeGreaterThanOrEqual(2));
  expect(sent.every(({ url }) => url.startsWith("/ingest/e/"))).toBe(true);
  const bodies = sent.map(({ options }) => {
    if (typeof options?.body !== "string") throw new Error("Expected a JSON body");
    return JSON.parse(options.body);
  });
  expect(
    bodies.some((body) =>
      body.batch.some((event: { event: string }) => event.event === "request_created"),
    ),
  ).toBe(true);
  expect(JSON.stringify(bodies)).not.toMatch(
    /private@example|AMB-0001|\$current_url|\$referrer|\$set/,
  );
  expect(window.localStorage.length + window.sessionStorage.length).toBe(0);
  expect(document.cookie).toBe(`${CONSENT_COOKIE}=1`);
  client.choose(false);
  const count = sent.length;
  client.capture("checkout", { quantity: 9 });
  window.dispatchEvent(
    new ErrorEvent("error", {
      error: new Error("private@example.org"),
      message: "Secret",
    }),
  );
  expect(sent).toHaveLength(count);
  expect(document.cookie).toBe(`${CONSENT_COOKIE}=0`);
  expect(window.localStorage.length + window.sessionStorage.length).toBe(0);
});
