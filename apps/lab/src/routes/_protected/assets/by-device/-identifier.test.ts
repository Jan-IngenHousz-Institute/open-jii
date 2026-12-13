// @vitest-environment happy-dom
import { QueryClient } from "@tanstack/react-query";
import { createMemoryHistory, createRouter } from "@tanstack/react-router";
import { beforeEach, expect, it, vi } from "vitest";

import { getDeviceAsset } from "../../../../modules/equipment/presentation/device-asset.functions.ts";
import { getSession } from "../../../../modules/identity/presentation/auth.functions.ts";
import { routeTree } from "../../../../routeTree.gen.ts";

vi.mock("../../../../modules/identity/presentation/auth.functions.ts", () => ({
  getSession: vi.fn(),
  getLoginProviders: vi.fn(() => []),
}));
vi.mock("../../../../modules/equipment/presentation/device-asset.functions.ts", () => ({
  getDeviceAsset: vi.fn(),
}));
vi.mock("../../../../lib/search-indexing.functions.ts", () => ({
  getSearchIndexing: vi.fn(async () => false),
}));
vi.mock("../../../../modules/analytics/presentation/analytics.functions.ts", () => ({
  getAnalyticsConfiguration: vi.fn(async () => ({ posthogKey: "" })),
}));
vi.mock("../../../../modules/telemetry/presentation/telemetry.functions.ts", () => ({
  getTelemetryAvailability: vi.fn(() => ({ enabled: true })),
}));
vi.mock("../../../../modules/equipment/presentation/register.functions.ts", () => ({
  getRegister: vi.fn(() => ({ assets: [{ assetTag: "AMBYTE-1" }] })),
  getTimeline: vi.fn(() => []),
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getSession).mockResolvedValue({
    user: { id: "fixture", accessStatus: "approved" },
  } as Awaited<ReturnType<typeof getSession>>);
});
function router() {
  return createRouter({
    routeTree,
    context: { queryClient: new QueryClient() },
    history: createMemoryHistory({
      initialEntries: ["/assets/by-device/20%3A6E%3AF1%3AFA%3A79%3A9C"],
    }),
  });
}
it("redirects a resolved device to its existing asset route", async () => {
  vi.mocked(getDeviceAsset).mockResolvedValue("AMBYTE-1");
  const app = router();
  await app.load();
  expect(app.state.location.pathname).toBe("/assets/AMBYTE-1");
  expect(getDeviceAsset).toHaveBeenCalledWith({
    data: { identifier: "20:6E:F1:FA:79:9C" },
  });
});
it("uses the route's not-found boundary for an unknown identifier", async () => {
  vi.mocked(getDeviceAsset).mockResolvedValue(null);
  const app = router();
  await app.load();
  expect(app.state.matches.at(-1)?.status).toBe("notFound");
});
it("sends a signed-out visitor to login before resolving an identifier", async () => {
  vi.mocked(getSession).mockResolvedValue(null);
  const app = router();
  await app.load();
  expect(app.state.location.pathname).toBe("/login");
  expect(app.state.location.search).toMatchObject({
    redirect: "/assets/by-device/20%3A6E%3AF1%3AFA%3A79%3A9C",
  });
  expect(getDeviceAsset).not.toHaveBeenCalled();
});

it("sends a pending member to access before resolving an identifier", async () => {
  vi.mocked(getSession).mockResolvedValue({
    user: { id: "fixture", accessStatus: "pending" },
  } as Awaited<ReturnType<typeof getSession>>);
  const app = router();
  await app.load();
  expect(app.state.location.pathname).toBe("/access");
  expect(getDeviceAsset).not.toHaveBeenCalled();
});
