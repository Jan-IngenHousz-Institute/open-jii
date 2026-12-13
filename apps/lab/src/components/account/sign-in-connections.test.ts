// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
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

const calls = vi.hoisted(() => ({ status: vi.fn(), fetch: vi.fn() }));
vi.mock("../../modules/identity/presentation/account-connections.functions.ts", () => ({
  getAccountConnections: calls.status,
}));
vi.mock("../../modules/identity/presentation/auth-client.ts", () => ({
  authClient: { $fetch: calls.fetch },
}));

import { SignInConnections } from "./sign-in-connections.tsx";

let root: Root;
let host: HTMLDivElement;
let cache: QueryClient;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  calls.status.mockReset();
  calls.fetch.mockReset();
  calls.status.mockResolvedValue({
    github: true,
    openjii: false,
    enabled: true,
    loginUrl: "https://openjii.org/login",
  });
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  cache.clear();
  host.remove();
});
async function render(eligible = true) {
  const route = createRootRoute({
    component: () => h(SignInConnections, { userId: "fixture", eligible }),
  });
  const router = createRouter({
    routeTree: route,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  await router.load();
  await act(async () => {
    root.render(h(QueryClientProvider, { client: cache }, h(RouterProvider, { router })));
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
}
async function click(text: string) {
  const button = [...host.querySelectorAll("button")].find((node) => node.textContent === text);
  if (!button) throw new Error(`Missing ${text}`);
  await act(async () => {
    button.click();
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
}
it("previews the live identity and requires a separate confirmation without posting email or profile ids", async () => {
  calls.fetch
    .mockResolvedValueOnce({
      data: {
        name: "Example researcher",
        email: "member@example.invalid",
        challenge: "challenge",
        expiresAt: new Date(Date.now() + 300000).toISOString(),
      },
    })
    .mockResolvedValueOnce({ data: { connected: true } });
  await render();
  expect(calls.fetch).not.toHaveBeenCalled();
  await click("Connect openJII");
  expect(calls.fetch).toHaveBeenCalledTimes(1);
  expect(calls.fetch.mock.calls[0]).toEqual([
    "/connect/openjii/prepare",
    { method: "POST", body: {} },
  ]);
  expect(host.textContent).toContain("member@example.invalid");
  expect(host.textContent).toContain("GitHub sign-in will keep working");
  calls.status.mockResolvedValue({
    github: true,
    openjii: true,
    enabled: true,
    seedOrganizationMode: true,
    loginUrl: "https://openjii.org/login",
  });
  await click("Confirm connection");
  expect(calls.fetch.mock.calls[1]).toEqual([
    "/connect/openjii/confirm",
    { method: "POST", body: { challenge: "challenge" } },
  ]);
  expect(host.textContent).toContain("GitHub and openJII are connected");
  expect(host.querySelector('a[href="/seeds"]')?.textContent).toBe("Open Seeds");
});
it("does not prepare a connection for pending accounts, and does not auto-confirm after a failed check", async () => {
  await render(false);
  expect(calls.status).not.toHaveBeenCalled();
  expect(calls.fetch).not.toHaveBeenCalled();
  await render(true);
  calls.fetch.mockResolvedValue({
    error: {
      message: "Sign in to openJII in this browser, then return and try again.",
    },
  });
  await click("Connect openJII");
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Sign in to openJII");
  expect(calls.fetch).toHaveBeenCalledTimes(1);
  expect(host.textContent).not.toContain("Confirm connection");
});
it("hides connection controls when the server does not offer the account connection flow", async () => {
  calls.status.mockResolvedValue({
    available: false,
    github: false,
    openjii: false,
    enabled: false,
    loginUrl: null,
  });
  await render();
  expect(host.textContent).not.toContain("Sign-in methods");
  expect(calls.fetch).not.toHaveBeenCalled();
});
