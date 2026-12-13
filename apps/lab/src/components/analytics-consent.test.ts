// @vitest-environment happy-dom
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { CONSENT_COOKIE, readConsent } from "../modules/analytics/core/models/analytics-consent.ts";
import {
  AnalyticsClient,
  getAnalytics,
} from "../modules/analytics/presentation/analytics-client.ts";
import { AnalyticsProvider, CookieSettingsButton } from "./analytics-consent.tsx";

vi.mock("../modules/analytics/presentation/analytics-client.ts", async (original) => ({
  ...(await original<typeof import("../modules/analytics/presentation/analytics-client.ts")>()),
  getAnalytics: vi.fn(),
}));
let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  // biome-ignore lint/suspicious/noDocumentCookie: fixture reset uses the same browser API as the app.
  document.cookie = `${CONSENT_COOKIE}=; Max-Age=0; Path=/`;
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
  const sdk = {
    capture: vi.fn(),
    identify: vi.fn(),
    reset: vi.fn(),
    set_config: vi.fn(),
    opt_out_capturing: vi.fn(),
    shutdown: vi.fn().mockResolvedValue(undefined),
  };
  const loader = vi.fn(async () => sdk);
  const client = new AnalyticsClient(key, loader);
  vi.mocked(getAnalytics).mockReturnValue(client);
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
  expect(loader).not.toHaveBeenCalled();
  await act(async () => button("Decline analytics").click());
  expect(readConsent(document.cookie)).toBe("declined");
  expect(document.querySelector('[aria-label="Analytics choice"]')).toBeNull();
  await act(async () => button("Cookie settings").click());
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Analytics is off");
  await act(async () => button("Accept analytics").click());
  expect(loader).toHaveBeenCalledTimes(1);
  expect(readConsent(document.cookie)).toBe("accepted");
  await act(async () => button("Cookie settings").click());
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Analytics is on");
  await act(async () => button("Withdraw consent").click());
  expect(readConsent(document.cookie)).toBe("declined");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});
