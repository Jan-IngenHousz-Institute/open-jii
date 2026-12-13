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

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { SidebarProvider } from "@repo/ui/components/sidebar";
import { ThemeProvider, ThemeToggle } from "@repo/ui/components/theme";

import { ThemeMenuItems } from "./nav-user.tsx";
import { navigationForRole, pageTitle } from "./navigation-config.ts";
import { NavigationSidebar } from "./navigation-sidebar.tsx";

let root: Root;
let host: HTMLDivElement;
let dark = false;
const listeners = new Set<(event: MediaQueryListEvent) => void>();
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  window.localStorage.clear();
  document.documentElement.className = "";
  dark = false;
  listeners.clear();
  vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
    matches: dark,
    media: query,
    onchange: null,
    addListener: (listener) => {
      if (listener) listeners.add(listener);
    },
    removeListener: (listener) => {
      if (listener) listeners.delete(listener);
    },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: () => true,
  }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

it("shows the administration group only for an exact admin role", async () => {
  for (const role of [undefined, "user", "superadmin", "user,admin"]) {
    const route = createRootRoute({
      component: () =>
        h(
          SidebarProvider,
          { defaultWidth: 232 },
          h(NavigationSidebar, {
            user: {
              name: "Researcher",
              email: "researcher@example.invalid",
              role,
            },
          }),
        ),
    });
    const router = createRouter({
      routeTree: route,
      history: createMemoryHistory({ initialEntries: ["/"] }),
    });
    await router.load();
    await act(async () => root.render(h(RouterProvider, { router })));
    const nav = host.querySelector('nav[aria-label="Main navigation"]');
    expect(nav?.textContent).toContain("Overview");
    expect(host.querySelector('a[href="/docs"]')).not.toBeNull();
    expect(host.querySelector('a[href="https://openjii.org/platform"]')?.getAttribute("rel")).toBe(
      "noopener noreferrer",
    );
    expect(
      Array.from(host.querySelectorAll("button")).some((button) =>
        button.textContent?.includes("Search equipment"),
      ),
    ).toBe(true);
    expect(nav?.textContent).toContain("Discoveries");
    expect(nav?.textContent?.includes("Administration")).toBe(role === "user,admin");
    if (role === "user,admin") {
      const button = Array.from(nav?.querySelectorAll("button") ?? []).find((node) =>
        node.textContent?.includes("Administration"),
      );
      await act(async () => button?.click());
      expect(nav?.textContent).toContain("People");
      expect(nav?.textContent).toContain("Projects");
      expect(nav?.textContent).toContain("Users");
      expect(nav?.querySelector('a[href="/admin/import"]')).not.toBeNull();
      expect(nav?.querySelector('a[href="/admin/kit-rules"]')).not.toBeNull();
      expect(nav?.querySelector("button[disabled]")?.textContent).toBe("Notifications");
    }
  }
  expect(navigationForRole("admin").admin).toHaveLength(9);
  expect(navigationForRole("admin").admin.some((item) => item.link.to === "/admin/loan-days")).toBe(
    true,
  );
  expect(pageTitle("/admin/loan-days")).toBe("Loan-day export | openJII Lab");
  expect(pageTitle("/admin/kit-rules")).toBe("Kit rules | openJII Lab");
  expect(pageTitle("/assets/AMB-0001")).toBe("Assets | openJII Lab");
});

it("hides Equipment navigation and search for a seed-only member even with a saved admin role", async () => {
  const route = createRootRoute({
    component: () =>
      h(
        SidebarProvider,
        { defaultWidth: 232 },
        h(NavigationSidebar, {
          user: {
            name: "Member",
            email: "member@example.invalid",
            role: "admin",
          },
          equipmentEnabled: false,
          seedsEnabled: true,
        }),
      ),
  });
  const router = createRouter({
    routeTree: route,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  await router.load();
  await act(async () => root.render(h(RouterProvider, { router })));
  expect(host.querySelector('a[href="/seeds"]')).not.toBeNull();
  expect(host.querySelector('a[href="/account"]')).not.toBeNull();
  for (const href of ["/assets", "/requests", "/admin/users", "/"])
    expect(host.querySelector(`a[href="${href}"]`)).toBeNull();
  expect(host.textContent).not.toContain("Search equipment");
  expect(host.textContent).not.toContain("Administration");
});

it("flips the effective theme and persists it under openJII's theme key", async () => {
  await act(async () =>
    root.render(
      h(
        ThemeProvider,
        { attribute: "class", defaultTheme: "system", enableSystem: true },
        h(ThemeToggle),
      ),
    ),
  );
  const button = host.querySelector("button");
  expect(button?.getAttribute("aria-label")).toBe("Switch to dark mode");
  await act(async () => button?.click());
  expect(document.documentElement.classList.contains("dark")).toBe(true);
  expect(localStorage.getItem("theme")).toBe("dark");
  expect(button?.getAttribute("aria-label")).toBe("Switch to light mode");
  await act(async () => button?.click());
  expect(localStorage.getItem("theme")).toBe("light");
  expect(document.documentElement.classList.contains("light")).toBe(true);
});

it("offers Light, Dark and System and follows system changes after selecting System", async () => {
  localStorage.setItem("theme", "light");
  await act(async () =>
    root.render(
      h(
        ThemeProvider,
        { attribute: "class", defaultTheme: "system", enableSystem: true },
        h(
          DropdownMenu,
          { defaultOpen: true },
          h(DropdownMenuTrigger, null, "Appearance"),
          h(DropdownMenuContent, null, h(ThemeMenuItems)),
        ),
      ),
    ),
  );
  const choices = Array.from(document.querySelectorAll('[role="menuitemradio"]'));
  expect(choices.map((node) => node.textContent)).toEqual(["Light", "Dark", "System"]);
  await act(async () => choices[2]?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  expect(localStorage.getItem("theme")).toBe("system");
  dark = true;
  await act(async () => {
    for (const listener of listeners)
      listener(
        new MediaQueryListEvent("change", {
          matches: true,
          media: "(prefers-color-scheme: dark)",
        }),
      );
  });
  expect(document.documentElement.classList.contains("dark")).toBe(true);
});

it("shows Seeds only when the server has granted access, retaining Equipment links", async () => {
  for (const seedsEnabled of [false, true]) {
    const route = createRootRoute({
      component: () =>
        h(
          SidebarProvider,
          { defaultWidth: 232 },
          h(NavigationSidebar, {
            user: {
              name: "Pilot",
              email: "pilot@example.invalid",
              role: "admin",
            },
            seedsEnabled,
          }),
        ),
    });
    const router = createRouter({
      routeTree: route,
      history: createMemoryHistory({ initialEntries: ["/"] }),
    });
    await router.load();
    await act(async () => root.render(h(RouterProvider, { router })));
    expect(host.querySelector('a[href="/seeds"]') !== null).toBe(seedsEnabled);
    expect(
      host.querySelector('a[href="/assets?q=&types=%5B%5D"]') ??
        [...host.querySelectorAll("a")].find((a) => a.getAttribute("href")?.startsWith("/assets")),
    ).toBeTruthy();
    expect(host.querySelector('a[aria-label="openJII Lab overview"]')).not.toBeNull();
  }
  expect(pageTitle("/seeds/lots/L-000001")).toBe("Seeds | openJII Lab");
});

it("shows Trials only inside an enabled Seeds navigation group", async () => {
  for (const seedsEnabled of [false, true]) {
    const route = createRootRoute({
      component: () =>
        h(
          SidebarProvider,
          { defaultWidth: 232 },
          h(NavigationSidebar, {
            user: { name: "Pilot", email: "pilot@example.test", role: "user" },
            seedsEnabled,
          }),
        ),
    });
    const router = createRouter({
      routeTree: route,
      history: createMemoryHistory({ initialEntries: ["/"] }),
    });
    await router.load();
    await act(async () => root.render(h(RouterProvider, { router })));
    expect(!!host.querySelector('a[href="/seeds/trials"]')).toBe(seedsEnabled);
  }
});

it("shows proposals and account only for an open-level user with a saved admin role", async () => {
  const route = createRootRoute({
    component: () =>
      h(
        SidebarProvider,
        { defaultWidth: 232 },
        h(NavigationSidebar, {
          user: {
            name: "Fixture researcher",
            email: "fixture@example.invalid",
            role: "admin",
          },
          equipmentEnabled: false,
          proposalsEnabled: true,
        }),
      ),
  });
  const router = createRouter({
    routeTree: route,
    history: createMemoryHistory({ initialEntries: ["/proposals"] }),
  });
  await router.load();
  await act(async () => root.render(h(RouterProvider, { router })));
  const nav = host.querySelector('nav[aria-label="Main navigation"]');
  expect(nav?.querySelector('a[href="/proposals"]')).not.toBeNull();
  for (const target of [
    "/assets",
    "/allocations",
    "/locations",
    "/requests",
    "/admin/users",
    "/admin/import",
    "/seeds",
  ])
    expect(host.querySelector(`a[href^="${target}"]`)).toBeNull();
  expect(host.querySelector('a[href="/account"]')).not.toBeNull();
  expect(host.textContent).not.toContain("Search equipment");
  expect(host.textContent).not.toContain("Administration");
});
