import { QueryClient } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  telemetry: vi.fn(),
  dashboard: vi.fn(),
}));
vi.mock("../modules/identity/presentation/auth.functions.ts", () => ({
  getOpenProposalsAvailability: async () => false,
  getSession: mocks.session,
  getLoginProviders: vi.fn(),
}));
vi.mock("../modules/telemetry/presentation/telemetry.functions.ts", () => ({
  getTelemetryAvailability: mocks.telemetry,
}));

import { Route as Protected } from "./_protected.tsx";
import { Route as Home } from "./index.tsx";
import { Route as Login } from "./login.tsx";

function routerFor(path: string) {
  const root = createRootRouteWithContext<{ queryClient: QueryClient }>()({
    loader: async () => ({
      environment: "local" as "local" | "prod" | "dev",
      posthogKey: "",
      allowSearchIndexing: false,
    }),
  });
  const home = createRoute({
    getParentRoute: () => root,
    path: "/",
    beforeLoad: Home.options.beforeLoad,
    loader: Home.options.loader,
  });
  const protectedRoute = createRoute({
    getParentRoute: () => root,
    id: "_protected",
    beforeLoad: Protected.options.beforeLoad,
  });
  const asset = createRoute({
    getParentRoute: () => protectedRoute,
    path: "assets/$tag",
  });
  const access = createRoute({ getParentRoute: () => root, path: "access" });
  const login = createRoute({
    getParentRoute: () => root,
    path: "login",
    validateSearch: Login.options.validateSearch,
    beforeLoad: Login.options.beforeLoad,
  });
  const dashboard = createRoute({
    getParentRoute: () => protectedRoute,
    path: "dashboard",
    loader: mocks.dashboard,
  });
  return createRouter({
    routeTree: root.addChildren([
      home,
      protectedRoute.addChildren([asset, dashboard]),
      login,
      access,
    ]),
    history: createMemoryHistory({ initialEntries: [path] }),
    context: { queryClient: new QueryClient() },
    isServer: true,
  });
}
it.each([null, { user: { accessStatus: "approved" } }, { needsTerms: true }])(
  "renders the public home without reading session or private data",
  async (session) => {
    vi.clearAllMocks();
    mocks.session.mockResolvedValue(session);
    const router = routerFor("/");
    const query = vi.spyOn(router.options.context.queryClient, "ensureQueryData");
    await router.load();
    expect(router._serverResult?.type).toBe("render");
    expect(mocks.session).not.toHaveBeenCalled();
    expect(mocks.telemetry).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
  },
);
it.each([
  ["/login", "/dashboard"],
  ["/login?redirect=%2F", "/dashboard"],
  ["/login?redirect=%2Flogin%2F", "/dashboard"],
  ["/login?redirect=https%3A%2F%2Fexample.org", "/dashboard"],
  [
    "/login?redirect=%2Fassets%2FAMY-0001%3Fview%3Ddetails%23history",
    "/assets/AMY-0001?view=details#history",
  ],
])("continues a signed-in visit to %s", async (path, target) => {
  mocks.session.mockResolvedValue({ user: { accessStatus: "approved" } });
  const router = routerFor(path);
  await router.load();
  const result = router._serverResult;
  expect(result?.type).toBe("redirect");
  if (result?.type === "redirect") expect(result.redirect.options.href).toBe(target);
});
it("preserves the QR asset return target and allows it after sign-in", async () => {
  mocks.session.mockResolvedValue(null);
  const anonymous = routerFor("/assets/AMY-0001");
  await anonymous.load();
  const result = anonymous._serverResult;
  expect(result?.type).toBe("redirect");
  if (result?.type !== "redirect") throw new Error("Expected login redirect");
  expect(result.redirect.options).toMatchObject({
    to: "/login",
    search: { redirect: "/assets/AMY-0001", error: "" },
  });
  mocks.session.mockResolvedValue({
    user: {
      id: "fixture",
      name: "Demo researcher",
      role: "user",
      accessStatus: "approved",
    },
  });
  mocks.telemetry.mockResolvedValue({ enabled: false, message: "Fixture" });
  const signedIn = routerFor("/assets/AMY-0001");
  await signedIn.load();
  expect(signedIn._serverResult?.type).toBe("render");
  expect(
    signedIn._serverResult?.type === "render"
      ? signedIn._serverResult.matches.at(-1)?.pathname
      : undefined,
  ).toBe("/assets/AMY-0001");
});

it.each(["pending", "rejected", "revoked", undefined])(
  "redirects %s dashboard identities before any private query",
  async (accessStatus) => {
    mocks.session.mockResolvedValue({ user: { id: "fixture", accessStatus } });
    mocks.telemetry.mockClear();
    const router = routerFor("/dashboard");
    const query = vi.spyOn(router.options.context.queryClient, "ensureQueryData");
    await router.load();
    const result = router._serverResult;
    expect(result?.type).toBe("redirect");
    if (result?.type !== "redirect") throw new Error("Expected access redirect");
    expect(result.redirect.options.to).toBe("/access");
    expect(query).not.toHaveBeenCalled();
    expect(mocks.dashboard).not.toHaveBeenCalled();
    expect(mocks.telemetry).not.toHaveBeenCalled();
  },
);
