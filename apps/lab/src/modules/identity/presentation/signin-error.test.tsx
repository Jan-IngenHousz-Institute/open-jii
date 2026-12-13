// @vitest-environment happy-dom
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";

import {
  OPENJII_EMAIL_CONFLICT_MESSAGE,
  OPENJII_RETURNING_EMAIL_CONFLICT_MESSAGE,
} from "../core/rules/signin-messages.ts";
import { SigninError } from "./signin-error.tsx";

it.each([
  [OPENJII_EMAIL_CONFLICT_MESSAGE, true],
  [OPENJII_RETURNING_EMAIL_CONFLICT_MESSAGE, false],
  ["openJII sign-in could not be completed. Please try again.", false],
])("renders sign-in guidance for %s", async (message, conflict) => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => h(SigninError, { message }),
    }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  try {
    await act(async () => {
      await router.load();
      root.render(h(RouterProvider, { router }));
    });
    expect(host.textContent).toContain(message);
    if (conflict) {
      expect(host.textContent).toContain("then choose Connect openJII");
      expect(host.querySelector("a")?.getAttribute("href")).toBe("/account");
    } else expect(host.querySelector("a")).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
