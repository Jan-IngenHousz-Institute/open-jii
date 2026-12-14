// @vitest-environment happy-dom
// @vitest-environment-options {"url":"https://lab.openjii.org/"}
import { afterEach, expect, it, vi } from "vitest";
import { z } from "zod";

import { AnalyticsClient } from "./analytics-client.ts";
import type { BrowserSdk } from "./analytics-client.ts";
import { browserConfig } from "./browser-config.ts";
import { migrateLegacyConsent } from "./consent-migration.ts";
import {
  consentCookie,
  consentCookieName,
  readConsent,
  storeCookie,
  writeConsent,
} from "./consent.ts";
import { fakeSdk } from "./fake-sdk.ts";
import { publicAnalyticsKey } from "./public-key.ts";
import { defineEvents, shapeEvent } from "./shape-event.ts";

const key = "phc_fixture";
const cookie = consentCookie("prod");
const options = {
  key,
  environment: "prod" as const,
  service: "lab" as const,
  routeTemplate: (path: string) => (path.startsWith("/assets/") ? "/assets/:tag" : "/other"),
  events: defineEvents({ checkout: z.object({ quantity: z.number().int() }) }),
};
let disconnect: (() => void) | undefined;
afterEach(() => {
  disconnect?.();
  disconnect = undefined;
  storeCookie(cookie, "");
  storeCookie({ ...cookie, name: cookie.name + "_accepted_at" }, "");
  storeCookie({ ...cookie, name: cookie.name + "_out_at" }, "");
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("limits public configuration to non-placeholder project tokens", () => {
  for (const value of [
    undefined,
    "phc_0000",
    "phx_private",
    "phs_private",
    "phc_",
    "phc_a/",
    "phc_" + "a".repeat(257),
  ])
    expect(publicAnalyticsKey({ POSTHOG_KEY: value })).toBe("");
  expect(publicAnalyticsKey({ POSTHOG_KEY: " " + key + " " })).toBe(key);
  expect(consentCookieName("dev")).toBe("openjii_analytics_consent_dev");
  expect(consentCookie("local").domain).toBeUndefined();
  expect(readConsent("x=1; x=0", "x")).toBe("declined");
});
it("pins the shared recorder and transport configuration", () => {
  const config = browserConfig(options, true, new AbortController().signal);
  expect({
    ...config,
    fetch_options: { ...config.fetch_options, signal: undefined },
  }).toMatchSnapshot();
  expect(
    config.session_recording.maskCapturedNetworkRequestFn({
      name: "https://lab.openjii.org/assets/AMB-0001?q=name",
    }),
  ).toEqual({ name: "https://lab.openjii.org/assets/:tag" });
});

for (const host of ["lab.openjii.org", "openjii.org"]) {
  it("migrates all 81 combinations on " + host, () => {
    (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(
      "https://" + host + "/",
    );
    for (const shared of ["", "1", "0"])
      for (const lab of ["", "1", "0"])
        for (const web of ["", "accepted", "rejected"])
          for (const sdk of ["", "1", "0"]) {
            storeCookie(cookie, shared);
            const old = (name: string, value: string) => storeCookie({ name, secure: true }, value);
            old("equipment_analytics_consent", lab);
            old("equipment_analytics_consent_out_at", "11");
            old("jii_cookie_consent", web);
            const storage = "__ph_opt_in_out_" + key;
            if (sdk) localStorage.setItem(storage, sdk);
            localStorage.setItem(storage + "_out_at", "11");
            migrateLegacyConsent(cookie, key);
            const decline = web === "rejected" || [shared, lab, sdk].includes("0");
            expect(readConsent(document.cookie, cookie.name)).toBe(
              decline ? "declined" : shared === "1" ? "accepted" : "pending",
            );
            expect(document.cookie).not.toMatch(/equipment_|jii_cookie/);
            expect(localStorage.length).toBe(0);
          }
  });
}

it("validates named properties and shapes URLs, exceptions and referrers", () => {
  const shape = shapeEvent(options, true);
  expect(shape({ event: "unknown", properties: {} })).toBeNull();
  expect(shape({ event: "checkout", properties: { quantity: "oops" } })).toBeNull();
  const properties = {
    quantity: 1,
    secret: "extra",
    $ip: "unknown",
    $current_url: "https://lab.openjii.org/assets/AMB-0001?utm_source=mail&q=test#frag",
    $referrer: "https://example.test/a?token=secret",
  };
  expect(shape({ event: "checkout", properties })?.properties).toEqual({
    quantity: 1,
    $current_url: "https://lab.openjii.org/assets/:tag?utm_source=mail",
    $referrer: "https://example.test",
    environment: "prod",
    service: "lab",
    page: "/other",
  });
  const event = {
    event: "$exception",
    properties: {
      $exception_list: [
        {
          value: "Fail " + "person" + "@example.test AMB-0001",
          stacktrace: { frames: [{ filename: "bundle.js", function: "read" }] },
        },
      ],
    },
  };
  const result = JSON.stringify(shape(event));
  expect(result).toContain("bundle.js");
  expect(result).toContain("Fail [email] [tag]");
  expect(shapeEvent({ ...options, environment: "local" }, true)(event)).toBeNull();
  expect(shapeEvent(options, false)(event)).toBeNull();
});

it("applies a choice made during import and drops stale generations", async () => {
  let resolve!: (sdk: BrowserSdk) => void;
  const deferred = new Promise<BrowserSdk>((done) => {
    resolve = done;
  });
  const sdk = fakeSdk();
  const client = new AnalyticsClient({ ...options, load: () => deferred });
  disconnect = client.connect();
  client.setUser({ id: "member" });
  client.choose(true);
  resolve(sdk);
  await vi.waitFor(() => expect(sdk.init).toHaveBeenCalledTimes(1));
  expect(sdk.init.mock.calls[0][1].persistence).toBe("localStorage+cookie");
  expect(sdk.identify).toHaveBeenCalledWith("member", undefined);
  client.capture("checkout", { quantity: 1 });
  expect(sdk.capture).toHaveBeenCalledWith("checkout", { quantity: 1 });
  client.choose(false);
  expect(sdk.init.mock.calls[0][1].fetch_options.signal.aborted).toBe(true);
  expect(sdk.shutdown).toHaveBeenCalled();
  expect(document.cookie).toContain(cookie.name + "_out_at=");
});

it("reconciles focus, page restoration, expiry, sign-out and flags", async () => {
  const sdk = fakeSdk();
  const client = new AnalyticsClient({ ...options, load: () => Promise.resolve(sdk) });
  disconnect = client.connect();
  const user = { id: "member", email: "member" + "@example.test" };
  client.setUser(user);
  client.setFlagProperties({ email: user.email, organizationIds: ["org"] });
  await vi.waitFor(() =>
    expect(sdk.setPersonPropertiesForFlags).toHaveBeenCalledWith({ organization_ids: "org" }, true),
  );
  expect(sdk.identify).not.toHaveBeenCalled();
  expect(client.isFeatureEnabled("feature")).toBe(true);
  writeConsent("accepted", cookie);
  window.dispatchEvent(new Event("focus"));
  await vi.waitFor(() => expect(sdk.identify).toHaveBeenCalled());
  expect(sdk.setPersonProperties).toHaveBeenCalledWith({
    email: user.email,
    organization_ids: "org",
  });
  client.setUser(null);
  expect(client.active).toBe(true);
  sessionStorage.setItem("ph_lab_prod_window_id", "old");
  localStorage.setItem("ph_lab_prod", "old");
  storeCookie(cookie, "");
  window.dispatchEvent(new Event("pageshow"));
  expect(client.consent).toBe("pending");
  expect(localStorage.length + sessionStorage.length).toBe(0);
});

it("the installed SDK reads the same cookie and captures without storage after decline", async () => {
  vi.spyOn(window, "fetch").mockImplementation(() => Promise.resolve(Response.json({})));
  vi.spyOn(window.navigator, "sendBeacon").mockReturnValue(true);
  vi.spyOn(globalThis, "fetch").mockImplementation(() => Promise.resolve(Response.json({})));
  const { PostHog } = await import("posthog-js");
  const sdk = new PostHog();
  const config = browserConfig(options, false, new AbortController().signal);
  writeConsent("declined", cookie);
  sdk.init(key, {
    ...config,
    opt_out_useragent_filter: true,
    disable_external_dependency_loading: true,
  });
  expect(sdk.has_opted_out_capturing()).toBe(true);
  expect(sdk.capture("$pageview")?.properties).toMatchObject({
    $cookieless_mode: true,
    distinct_id: "$posthog_cookieless",
    service: "lab",
  });
  expect(localStorage.length + sessionStorage.length).toBe(0);
  writeConsent("accepted", cookie);
  expect(sdk.has_opted_out_capturing()).toBe(false);
  await sdk.shutdown();
});

it("validates data-attr actions and rejects email as an identity", async () => {
  const sdk = fakeSdk();
  writeConsent("accepted", cookie);
  const client = new AnalyticsClient({
    ...options,
    events: { ui_clicked: z.object({ action: z.literal("checkout") }) },
    load: () => Promise.resolve(sdk),
  });
  disconnect = client.connect();
  await vi.waitFor(() => expect(sdk.init).toHaveBeenCalled());
  client.setUser({ id: "user" + "@example.test" });
  expect(sdk.identify).not.toHaveBeenCalled();
  const host = document.createElement("div");
  host.innerHTML =
    '<button data-attr="checkout"><span>private</span></button><button data-attr="unknown">Secret</button><input data-attr="checkout">';
  document.body.append(host);
  host.querySelector("span")?.click();
  host.querySelectorAll("button")[1].click();
  host.querySelector("input")?.click();
  expect(sdk.capture.mock.calls).toEqual([["ui_clicked", { action: "checkout" }]]);
  host.remove();
});

it.each(["lab", "web"] as const)(
  "prevents remote canvas, header, body or console capture on %s",
  (service) => {
    const config = browserConfig({ ...options, service }, true, new AbortController().signal);
    expect(config.enable_recording_console_log).toBe(false);
    expect(config.session_recording).toMatchObject({
      captureCanvas: { recordCanvas: false },
      recordHeaders: false,
      recordBody: false,
    });
    if (service === "web")
      for (const field of [
        "maskAllInputs",
        "maskTextSelector",
        "blockSelector",
        "maskAllElementAttributes",
        "maskAttributeFn",
      ])
        expect(config.session_recording).not.toHaveProperty(field);
  },
);

it("blocks Lab portals outside protected content", () => {
  const config = browserConfig(options, true, new AbortController().signal);
  const { blockSelector } = config.session_recording;
  for (const role of ["dialog", "alertdialog", "listbox", "menu", "tooltip"]) {
    const portal = document.createElement("div");
    portal.setAttribute("role", role);
    expect(portal.matches(blockSelector ?? "none"), role).toBe(true);
  }
});

it.each([
  ["upper ABCDEFGH%40example.org", "upper [email]"],
  ["triple fixture%252540example.invalid", "triple [email]"],
  ["six fixture%" + "25".repeat(5) + "40example.invalid", "six [email]"],
  ["deep fixture%" + "25".repeat(12) + "40example.invalid", "[redacted]"],
  ["GET /search?q=alice%20smith failed", "GET /search failed"],
  ["path /join/ABC%2FDEF", "path /join/:code"],
  ["path %2Fjoin%2FABC%2FDEF", "path /join/:code"],
  ["GET /search?q=alice%0Abob%40example.org", "GET /search"],
  ["GET /search%3Fq=first%20second failed", "GET /search failed"],
  ["GET /search%2523first%2520second failed", "GET /search failed"],
  ["GET /search?q=first+second%26sort=name", "GET /search"],
  ["GET /search#first%09second failed", "GET /search failed"],
  ["GET /search%3fq=first%26next=second+third", "GET /search"],
  ["GET /join/ABC%252fDEF?next=one%20two", "GET /join/:code"],
  ["Retry? Attempt # 2", "Retry? Attempt # 2"],
  ["DATABASE", "[code]"],
  ["label caf%C3%A9", "label café"],
  ["Lookup failed for alice%40example.org", "Lookup failed for [email]"],
  ["encoded carol%2540example.org", "encoded [email]"],
  ["malformed %zz user%40example.test", "malformed %zz [email]"],
  ["mail " + "unit" + "@example.invalid", "mail [email]"],
  ["url /assets/P-0001?name=private#more", "url /assets/:tag"],
  ["relative ../work?q=secret", "relative ../work"],
  ["https://example.test/a?token=abc#def", "https://example.test/a"],
  ["P-0001 S-001 ab-0012 S01234567", "[tag] [tag] [tag] [tag]"],
  ["lab:AbCdEf123 code ABCD2345 and ABCD-EFGH", "[id] code [code] and [code]"],
  ["url /en-US/join/abcd2345", "url /en-US/join/:code"],
  ["fixture name and status 503", "fixture name and status 503"],
])("scrubs exception text %s", (value, expected) => {
  const shape = shapeEvent(options, true);
  const result = shape({ event: "$exception", properties: { $exception_list: [{ value }] } });
  expect(result?.properties.$exception_list).toEqual([{ value: expected }]);
});
it.each(["filename", "abs_path"])(
  "templates exception frame %s without losing static scripts",
  (field) => {
    const shape = shapeEvent(options, true);
    const result = shape({
      event: "$exception",
      properties: {
        $exception_list: [
          {
            stacktrace: {
              frames: [
                { [field]: "https://openjii.org/en-US/join/ABCD2345?q=private" },
                { [field]: "/assets/P-0001?private" },
                { [field]: "/_build/chunk-12345.js?private" },
              ],
            },
          },
        ],
      },
    });
    expect(result?.properties.$exception_list).toEqual([
      {
        stacktrace: {
          frames: [
            { [field]: "https://openjii.org/other" },
            { [field]: location.origin + "/assets/:tag" },
            { [field]: "/_build/chunk-12345.js" },
          ],
        },
      },
    ]);
  },
);

it("keeps a resolved flag stable while an acceptance reloads flag results", async () => {
  const sdk = fakeSdk();
  const client = new AnalyticsClient({ ...options, load: () => Promise.resolve(sdk) });
  disconnect = client.connect();
  await vi.waitFor(() => expect(client.isFeatureEnabled("shared")).toBe(true));
  const results: (boolean | undefined)[] = [];
  client.onFeatureFlags(() => results.push(client.isFeatureEnabled("shared")));
  sdk.isFeatureEnabled.mockReturnValue(undefined);
  client.choose(true);
  await vi.waitFor(() => expect(sdk.init).toHaveBeenCalledTimes(2));
  expect(results).not.toContain(undefined);
  sdk.isFeatureEnabled.mockReturnValue(false);
  sdk.onFeatureFlags.mock.calls.at(-1)?.[0]();
  expect(results.at(-1)).toBe(false);
});
it("queues only errors captured after acceptance during import", async () => {
  const sdk = fakeSdk();
  const client = new AnalyticsClient({ ...options, load: () => Promise.resolve(sdk) });
  disconnect = client.connect();
  client.captureException("pending");
  client.choose(true);
  client.captureException("accepted");
  await vi.waitFor(() => expect(sdk.init).toHaveBeenCalledOnce());
  expect(sdk.captureException.mock.calls.map(([error]) => error)).toEqual(["accepted"]);
});

it("keeps only the newest five exceptions through a pending import and discards them on withdrawal", async () => {
  writeConsent("accepted", cookie);
  const sdk = fakeSdk();
  const client = new AnalyticsClient({ ...options, load: () => Promise.resolve(sdk) });
  disconnect = client.connect();
  for (let n = 0; n < 6; n++) client.captureException(n);
  client.choose(true);
  await vi.waitFor(() => expect(sdk.init).toHaveBeenCalled());
  expect(sdk.captureException.mock.calls.map(([n]) => n)).toEqual([1, 2, 3, 4, 5]);
  disconnect();
  disconnect = client.connect();
  client.captureException("old user");
  client.choose(false);
  await vi.waitFor(() => expect(sdk.init).toHaveBeenCalledTimes(2));
  expect(sdk.captureException).toHaveBeenCalledTimes(5);
});

it("reports an accepted child error captured before connect", async () => {
  writeConsent("accepted", cookie);
  const sdk = fakeSdk();
  const client = new AnalyticsClient({ ...options, load: () => Promise.resolve(sdk) });
  const error = new Error("fixture%40example.invalid");
  client.captureException(error, { boundary: "locale" });
  disconnect = client.connect();
  await vi.waitFor(() => expect(sdk.init).toHaveBeenCalledOnce());
  expect(sdk.captureException).toHaveBeenCalledExactlyOnceWith(error, { boundary: "locale" });
});

it.each(["pending", "declined", "no key"])("discards pre-connect errors with %s", async (state) => {
  const sdk = fakeSdk();
  const load = vi.fn(() => Promise.resolve(sdk));
  const client = new AnalyticsClient({ ...options, key: state === "no key" ? "" : key, load });
  client.captureException(new Error("not accepted"));
  if (state === "declined") client.choose(false);
  disconnect = client.connect();
  client.choose(true);
  if (state === "no key") expect(load).not.toHaveBeenCalled();
  else await vi.waitFor(() => expect(sdk.init).toHaveBeenCalled());
  expect(sdk.captureException).not.toHaveBeenCalled();
});

it("never restores an unmarked identity or lets a marker grant consent", () => {
  const marker = cookie.name + "_accepted_at";
  storeCookie({ ...cookie, name: marker }, "123");
  localStorage.setItem(marker, "123");
  const sdk = fakeSdk();
  const client = new AnalyticsClient({ ...options, load: () => Promise.resolve(sdk) });
  disconnect = client.connect();
  expect(client.active).toBe(false);
  expect(document.cookie).not.toContain(marker);
  expect(localStorage.getItem(marker)).toBeNull();
  disconnect();
  storeCookie(cookie, "1");
  localStorage.setItem("ph_lab_prod", "stale");
  localStorage.setItem("ph_debug", "true");
  disconnect = client.connect();
  expect(client.active).toBe(true);
  expect(localStorage.length).toBe(0);
  expect(sdk.init).not.toHaveBeenCalled();
});

it("invalidates old storage when the acceptance changes during SDK import", async () => {
  const marker = cookie.name + "_accepted_at";
  writeConsent("accepted", cookie);
  const sdk = fakeSdk();
  const client = new AnalyticsClient({ ...options, load: () => Promise.resolve(sdk) });
  disconnect = client.connect();
  localStorage.setItem("ph_lab_prod", "old");
  storeCookie({ ...cookie, name: marker }, "123");
  await vi.waitFor(() => expect(sdk.init).toHaveBeenCalledOnce());
  expect(localStorage.getItem("ph_lab_prod")).toBeNull();
  expect(localStorage.getItem(marker)).toBe("123");
  client.choose(false);
  expect(localStorage.getItem(marker)).toBeNull();
  expect(document.cookie).not.toContain(marker);
});

it("does not restore a pre-connect report if the visitor declines and accepts again", async () => {
  writeConsent("accepted", cookie);
  const sdk = fakeSdk();
  const client = new AnalyticsClient({ ...options, load: () => Promise.resolve(sdk) });
  client.captureException(new Error("earlier choice"));
  client.choose(false);
  client.choose(true);
  disconnect = client.connect();
  await vi.waitFor(() => expect(sdk.init).toHaveBeenCalledOnce());
  expect(sdk.captureException).not.toHaveBeenCalled();
});
