import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useMyOrganizations } from "./use-my-organizations";

const mocks = vi.hoisted(() => {
  const session: { user: { id: string } | undefined } = { user: { id: "user-1" } };
  return { list: vi.fn<() => Promise<unknown>>(), session };
});

vi.mock("~/features/auth/hooks/use-session", () => ({
  useSession: () => mocks.session,
}));
vi.mock("~/shared/api/orpc", () => ({
  orpc: {
    organizations: {
      listMyOrganizations: {
        queryKey: () => ["listMyOrganizations"],
        queryOptions: (options: Record<string, unknown>) => ({
          queryFn: () => mocks.list(),
          ...options,
        }),
      },
    },
  },
}));

let queryClient: QueryClient;

function wrapper({ children }: { children: React.ReactNode }) {
  return React.createElement(QueryClientProvider, { client: queryClient }, children);
}

beforeEach(() => {
  mocks.list.mockReset().mockResolvedValue([{ id: "org-1" }]);
  mocks.session.user = { id: "user-1" };
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

describe("useMyOrganizations", () => {
  it("reads the signed-in user's organizations under their own key", async () => {
    const { result } = renderHook(() => useMyOrganizations(), { wrapper });

    await waitFor(() => expect(result.current.data).toEqual([{ id: "org-1" }]));
    expect(queryClient.getQueryData(["listMyOrganizations", { principal: "user-1" }])).toEqual([
      { id: "org-1" },
    ]);
  });

  it("asks nothing before anyone is signed in", () => {
    mocks.session.user = undefined;

    renderHook(() => useMyOrganizations(), { wrapper });

    expect(mocks.list).not.toHaveBeenCalled();
  });
});
