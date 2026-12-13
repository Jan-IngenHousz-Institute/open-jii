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
import { expect, it, vi } from "vitest";

import { getSeedLotHistory } from "../../modules/seeds/presentation/seeds-history.functions.ts";
import { SeedLotHistory } from "./lot-history.tsx";

vi.mock("../../modules/seeds/presentation/seeds-history.functions.ts", () => ({
  getSeedLotHistory: vi.fn(),
}));

it("links each sowing event to its trial code and names its plot and replicate", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.mocked(getSeedLotHistory).mockResolvedValue({
    lot: { id: "lot", code: "001a" },
    events: [
      "Sowing draft saved",
      "Sowing confirmed",
      "Sowing cancelled",
      "Sowing draft removed",
    ].map((title, sequence) => ({
      id: String(sequence),
      sequence,
      title,
      createdAt: new Date("2026-11-20T00:00:00Z"),
      actorName: "Researcher",
      category: "other",
      correctsId: null,
      reason: null,
      packet: { id: "packet", code: "P-T2-A" },
      trial: { id: "trial-id", code: "T-000001", plot: "A 1", replicate: "R1" },
      move: null,
      stock: null,
    })),
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const routeTree = createRootRoute({
    component: () =>
      h(SeedLotHistory, {
        lotId: "lot",
        seedQueryScope: ["seeds", "member", "collection"],
        filter: "all",
        onFilterChange: () => {},
      }),
  });
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  try {
    await router.load();
    await act(async () => {
      root.render(h(QueryClientProvider, { client }, h(RouterProvider, { router })));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    const links = [...host.querySelectorAll("a")].filter((link) =>
      link.textContent?.startsWith("Trial "),
    );
    expect(links).toHaveLength(4);
    for (const link of links) {
      expect(link.getAttribute("href")).toBe("/seeds/trials/trial-id");
      expect(link.textContent).toBe("Trial T-000001 · Plot A 1 · Replicate R1");
    }
  } finally {
    await act(async () => root.unmount());
    client.clear();
    host.remove();
  }
});
