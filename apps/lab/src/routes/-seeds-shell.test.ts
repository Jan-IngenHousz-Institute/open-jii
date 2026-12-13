// @vitest-environment happy-dom
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
} from "@tanstack/react-router";
import { beforeEach, expect, it, vi } from "vitest";

import { termsReturnSearch } from "../modules/identity/core/rules/terms-return.ts";

const access = vi.hoisted(() => ({
  status: "approved",
  proposals: false,
  needsTerms: false,
  telemetry: vi.fn(async () => ({ enabled: false, message: null })),
}));

vi.mock("../modules/identity/presentation/auth.functions.ts", () => ({
  getOpenProposalsAvailability: async () => access.proposals,
  getSession: async () => ({
    user: { id: "fixture", accessStatus: access.status },
    needsTerms: access.needsTerms,
  }),
}));
vi.mock("../modules/telemetry/presentation/telemetry.functions.ts", () => ({
  getTelemetryAvailability: access.telemetry,
}));
vi.mock("../modules/seeds/presentation/seeds.functions.ts", () => ({
  getSeedsAvailability: async () => {
    throw new Error("Seeds RPC transport failed");
  },
}));

import { Route as protectedRoute } from "./_protected.tsx";

function routerFor(path: string) {
  const root = createRootRoute({ component: Outlet });
  const layout = Object.assign(protectedRoute, {
    options: {
      ...protectedRoute.options,
      id: "_protected",
      getParentRoute: () => root,
    },
  });
  const seeds = createRoute({
    getParentRoute: () => layout,
    path: "seeds",
    component: () => null,
  });
  const lot = createRoute({
    getParentRoute: () => seeds,
    path: "lots/$code",
    component: () => null,
  });
  const terms = createRoute({
    getParentRoute: () => root,
    path: "terms",
    validateSearch: termsReturnSearch,
    component: () => null,
  });
  const equipment = createRoute({
    getParentRoute: () => layout,
    path: "assets",
    component: () => null,
  });
  const proposals = createRoute({
    getParentRoute: () => layout,
    path: "proposals",
  });
  const newProposal = createRoute({
    getParentRoute: () => proposals,
    path: "new",
  });
  const detail = createRoute({ getParentRoute: () => proposals, path: "$id" });
  const accessPage = createRoute({
    getParentRoute: () => root,
    path: "access",
    component: () => null,
  });
  return createRouter({
    routeTree: root.addChildren([
      layout.addChildren([
        equipment,
        seeds.addChildren([lot]),
        proposals.addChildren([newProposal, detail]),
      ]),
      accessPage,
      terms,
    ]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
}
beforeEach(() => {
  access.status = "approved";
  access.proposals = false;
  access.needsTerms = false;
});

it.each(["/seeds", "/seeds/lots/L-000001?history=stock#seed-packet-fixture"])(
  "returns to %s after the terms gate, preserving the full Seeds destination",
  async (path) => {
    access.status = "pending";
    access.needsTerms = true;
    const router = routerFor(path);
    await router.load();
    expect(router.state.location.pathname).toBe("/terms");
    expect(router.state.location.search).toEqual({ redirect: path });
  },
);
it("keeps Equipment's terms redirect without a return parameter", async () => {
  access.needsTerms = true;
  const router = routerFor("/assets?status=available#register");
  await router.load();
  expect(router.state.location.pathname).toBe("/terms");
  expect(router.state.location.search).toEqual({ redirect: "/dashboard" });
});

it("keeps Equipment navigation available when the Seeds availability RPC fails", async () => {
  access.status = "approved";
  const router = routerFor("/assets");
  await router.load();
  const match = router.state.matches.find((match) => match.routeId === protectedRoute.id);
  expect(match?.status).toBe("success");
  expect(match?.context).toMatchObject({
    seedsEnabled: false,
    session: { user: { id: "fixture" } },
  });
  expect(router.state.matches.at(-1)?.status).toBe("success");
});
it("lets a pending Equipment user reach the Seeds data guard without running Equipment reads", async () => {
  access.status = "pending";
  access.telemetry.mockClear();
  const router = routerFor("/seeds");
  await router.load();
  expect(router.state.matches.at(-1)?.status).toBe("success");
  expect(router.state.matches.at(-1)?.context).toMatchObject({
    equipmentEnabled: false,
  });
  expect(access.telemetry).not.toHaveBeenCalled();
});
it("keeps the Equipment navigation guard for a seed-only member", async () => {
  access.status = "pending";
  const router = routerFor("/assets");
  await router.load();
  expect(router.state.location.pathname).toBe("/access");
});

it.each(["/proposals", "/proposals/new", "/proposals/fixture-id"])(
  "opens only the proposal route %s when the server grants open access",
  async (path) => {
    access.status = "pending";
    access.proposals = true;
    const router = routerFor(path);
    await router.load();
    expect(router.state.location.pathname).toBe(path);
    expect(
      router.state.matches.find((match) => match.routeId === protectedRoute.id)?.context,
    ).toMatchObject({ equipmentEnabled: false, proposalsEnabled: true });
    const register = routerFor("/assets");
    await register.load();
    expect(register.state.location.pathname).toBe("/access");
  },
);
it.each(["/proposals", "/proposals/new", "/proposals/fixture-id"])(
  "keeps %s behind approval when open access is unavailable",
  async (path) => {
    access.status = "pending";
    const router = routerFor(path);
    await router.load();
    expect(router.state.location.pathname).toBe("/access");
  },
);
