import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Outlet,
} from "@tanstack/react-router";
import { RouterServer } from "@tanstack/react-router/ssr/server";
import { createServerEntry, getResponseStatus } from "@tanstack/react-start/server";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { expect, it, vi } from "vitest";

import { administrationMessages } from "../../../modules/identity/core/rules/administration-messages.ts";
import { Route as Admin, requireAdministrator, requireProvedAdministration } from "../admin.tsx";
import { redirectToAdminUsers } from "./index.tsx";

async function visit(
  role: string,
  path = "/admin/users",
  administration = { administration: true, message: null as string | null },
) {
  const loader = vi.fn(() => "private admin content");
  const root = createRootRouteWithContext<{
    session: { user: { role: string } };
  }>()({ component: Outlet });
  const admin = createRoute({
    getParentRoute: () => root,
    path: "admin",
    beforeLoad: () => {
      requireAdministrator(role);
      requireProvedAdministration(administration);
    },
    errorComponent: Admin.options.errorComponent,
  });
  const children = [
    "users",
    "privacy",
    "types",
    "sync",
    "reference",
    "notifications",
    "kit-rules",
    "import",
  ].map((path) =>
    createRoute({
      getParentRoute: () => admin,
      path,
      loader,
      component: () => createElement("p", null, "private admin content"),
    }),
  );
  const app = createRouter({
    routeTree: root.addChildren([
      admin.addChildren([
        ...children,
        createRoute({
          getParentRoute: () => admin,
          path: "/",
          beforeLoad: () => redirectToAdminUsers(),
        }),
      ]),
    ]),
    history: createMemoryHistory({ initialEntries: [path] }),
    context: { session: { user: { role } } },
    isServer: true,
  });
  const server = createServerEntry({
    fetch: async () => {
      await app.load();
      const result = app._serverResult;
      if (result?.type === "redirect") return result.redirect;
      if (result?.type !== "render") throw new Error("Expected SSR render");
      return new Response(
        renderToString(createElement(RouterServer, { router: app })),
        // Start's response pipeline applies explicit helper status over Router's default.
        {
          status: getResponseStatus() === 200 ? result.status : getResponseStatus(),
        },
      );
    },
  });
  const response = await server.fetch(new Request(`http://localhost${path}`));
  return { response, html: await response.text(), loader };
}

it.each(["users", "privacy", "types", "sync", "reference", "notifications", "kit-rules", "import"])(
  "refuses a member's direct /admin/%s request with a 403 page before loading private data",
  async (path) => {
    const { response, html, loader } = await visit("user", `/admin/${path}`);
    expect(response.status).toBe(403);
    expect(html).toContain("Administrators only");
    expect(html).toContain('href="/dashboard"');
    expect(html).not.toContain("private admin content");
    expect(loader).not.toHaveBeenCalled();
  },
);

it.each(["admin", "user,admin"])("allows %s to load admin content", async (role) => {
  const { response, html, loader } = await visit(role);
  expect(response.status).toBe(200);
  expect(html).toContain("private admin content");
  expect(loader).toHaveBeenCalledOnce();
});

it("refuses a member opening bare /admin before the index redirect", async () => {
  const { response, html, loader } = await visit("user", "/admin");
  expect(response.status).toBe(403);
  expect(html).toContain("Administrators only");
  expect(loader).not.toHaveBeenCalled();
});

it.each(["admin", "user,admin"])(
  "redirects %s from bare /admin to user administration",
  async (role) => {
    const { response, loader } = await visit(role, "/admin");
    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location") ?? "", "http://localhost");
    expect(location.pathname).toBe("/admin/users");
    expect(location.searchParams.get("offset")).toBe("0");
    expect(location.searchParams.get("search")).toBe("");
    expect(loader).not.toHaveBeenCalled();
  },
);

it.each(Object.values(administrationMessages))(
  "refuses a saved administrator without live JII membership with a 403 explanation: %s",
  async (message) => {
    const { response, html, loader } = await visit("admin", "/admin/users", {
      administration: false,
      message,
    });
    expect(response.status).toBe(403);
    expect(html).toContain("Administration unavailable");
    expect(html).toContain(message.replace(/'/g, "&#x27;"));
    expect(html).toContain('href="/account"');
    expect(html).not.toContain("private admin content");
    expect(loader).not.toHaveBeenCalled();
  },
);
