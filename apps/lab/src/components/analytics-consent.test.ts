// @vitest-environment happy-dom
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { AnalyticsClient } from "@repo/analytics/browser/client";
import { consentCookieName, readConsent } from "@repo/analytics/browser/consent";
import { fakeSdk } from "@repo/analytics/testing";

import {
  analyticsEvents,
  analyticsPage,
} from "../modules/analytics/core/models/analytics-events.ts";
import type * as AnalyticsModule from "../modules/analytics/presentation/analytics-client.ts";
import { createLabClient } from "../modules/analytics/presentation/analytics-client.ts";
import { AnalyticsProvider, CookieSettingsButton } from "./analytics-consent.tsx";

const CONSENT_COOKIE = consentCookieName("local");
vi.mock("../modules/analytics/presentation/analytics.functions.ts", () => ({
  getAnalyticsIdentity: vi.fn(),
}));
vi.mock("../modules/analytics/presentation/analytics-client.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof AnalyticsModule>()),
  createLabClient: vi.fn(),
}));
let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.cookie = `${CONSENT_COOKIE}=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/`;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.clearAllMocks();
});
async function mount(key: string) {
  const sdk = fakeSdk();
  const loader = vi.fn(() => Promise.resolve(sdk));
  const client = new AnalyticsClient({
    key,
    service: "lab",
    environment: "local",
    events: analyticsEvents,
    routeTemplate: analyticsPage,
    load: loader,
  });
  vi.mocked(createLabClient).mockReturnValue(client);
  const route = createRootRoute({
    component: () => h(AnalyticsProvider, { projectKey: key }, h(CookieSettingsButton)),
  });
  const router = createRouter({
    routeTree: route,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  await act(async () => {
    await router.load();
    root.render(h(RouterProvider, { router }));
  });
  return { client, loader };
}
function button(text: string) {
  const element = Array.from(document.querySelectorAll("button")).find(
    (element) => element.textContent === text,
  );
  if (!element) throw new Error(`Button not found: ${text}`);
  return element;
}

it("hides consent UI and loads no SDK when the public token is unset", async () => {
  const { loader } = await mount("");
  expect(document.querySelector('[aria-label="Analytics choice"]')).toBeNull();
  expect(host.textContent).toBe("");
  expect(document.cookie).toBe("");
  expect(loader).not.toHaveBeenCalled();
});

it("lets visitors decline, reopen settings, accept and withdraw", async () => {
  const { loader } = await mount("phc_fixture");
  expect(document.querySelector('[aria-label="Analytics choice"]')).not.toBeNull();
  expect(loader).toHaveBeenCalledTimes(1);
  await act(async () => button("Decline analytics").click());
  expect(readConsent(document.cookie, CONSENT_COOKIE)).toBe("declined");
  expect(document.querySelector('[aria-label="Analytics choice"]')).toBeNull();
  await act(async () => button("Cookie settings").click());
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Analytics is off");
  await act(async () => button("Accept analytics").click());
  expect(loader).toHaveBeenCalledTimes(3);
  expect(readConsent(document.cookie, CONSENT_COOKIE)).toBe("accepted");
  await act(async () => button("Cookie settings").click());
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Analytics is on");
  await act(async () => button("Withdraw consent").click());
  expect(readConsent(document.cookie, CONSENT_COOKIE)).toBe("declined");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});
