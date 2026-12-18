import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { organizationDirectoryQuery } from "~/shared/api/directory-queries";
import { deferred } from "~/shared/testing/deferred";
import { queryDefaultOptions } from "~/shared/ui/query-defaults";

import { useOrganizationOnboardingState } from "./use-organization-onboarding-state";

const listOrganizations = vi.hoisted(() => vi.fn());

vi.mock("~/features/auth/hooks/use-session", () => ({
  useSession: () => ({ user: { id: "reader-a" } }),
}));
vi.mock("~/shared/api/orpc", async () => {
  const { createRouterUtils } = await import("@orpc/tanstack-query");
  return {
    orpc: createRouterUtils({
      organizations: { listOrganizations: vi.fn<() => Promise<unknown>>() },
      search: {
        globalSearch: async ({ view, ...input }: { view: string; query?: string }) => ({
          view,
          data: (await listOrganizations(input)) as unknown,
        }),
      },
    }),
  };
});

function entry(id: string, membershipStatus: "none" | "pending_request" | "member") {
  return {
    id,
    name: `Org ${id}`,
    slug: null,
    logo: null,
    type: null,
    description: null,
    location: null,
    rorId: null,
    memberCount: 1,
    resourceCount: 0,
    visibility: "public" as const,
    membershipStatus,
  };
}

let client: QueryClient;

function wrapper({ children }: { children: React.ReactNode }) {
  return React.createElement(QueryClientProvider, { client }, children);
}

beforeEach(() => {
  listOrganizations.mockReset();
  client = new QueryClient({
    defaultOptions: { queries: { ...queryDefaultOptions.queries, retryDelay: 0 } },
  });
});

afterEach(() => {
  client.clear();
  onlineManager.setOnline(true);
});

describe("useOrganizationOnboardingState", () => {
  it("waits for related memberships and skips the wide directory for a member", async () => {
    const related = deferred<unknown>();
    listOrganizations.mockReturnValueOnce(related.promise);
    const { result } = renderHook(useOrganizationOnboardingState, { wrapper });

    expect(result.current.state).toBeUndefined();
    expect(result.current.isLoading).toBe(true);
    expect(listOrganizations.mock.calls[0]?.[0]).toEqual({ scope: "related", query: undefined });
    related.resolve({ organizations: [entry("a", "member")] });

    await waitFor(() => expect(result.current.state).toEqual({ kind: "member" }));
    expect(result.current.isLoading).toBe(false);
    expect(listOrganizations).toHaveBeenCalledOnce();
  });

  it("looks for a pending request in the unfiltered directory only after related answers", async () => {
    const directory = deferred<unknown>();
    listOrganizations
      .mockResolvedValueOnce({ organizations: [] })
      .mockReturnValueOnce(directory.promise);
    const { result } = renderHook(useOrganizationOnboardingState, { wrapper });

    await waitFor(() => expect(listOrganizations).toHaveBeenCalledTimes(2));
    expect(listOrganizations.mock.calls[1]?.[0]).toEqual({ scope: "all", query: undefined });
    expect(result.current.state).toBeUndefined();
    expect(result.current.isLoading).toBe(true);

    const pending = entry("b", "pending_request");
    directory.resolve({ organizations: [entry("a", "none"), pending] });
    await waitFor(() =>
      expect(result.current.state).toEqual({ kind: "pending", organization: pending }),
    );
  });

  it("uses the cached browse response, ignoring search results, while the directory refreshes", async () => {
    client.setQueryData(organizationDirectoryQuery("reader-a").queryKey, { organizations: [] });
    client.setQueryData(organizationDirectoryQuery("reader-a", { search: "a" }).queryKey, {
      organizations: [entry("a", "pending_request")],
    });
    listOrganizations
      .mockResolvedValueOnce({ organizations: [] })
      .mockReturnValueOnce(deferred<unknown>().promise);
    const { result } = renderHook(useOrganizationOnboardingState, { wrapper });

    await waitFor(() => expect(result.current.state).toEqual({ kind: "none" }));
    expect(result.current.isLoading).toBe(false);
  });

  describe.each(["related", "all"])("when the %s request fails", (scope) => {
    beforeEach(() => {
      if (scope === "all") listOrganizations.mockResolvedValueOnce({ organizations: [] });
      listOrganizations.mockRejectedValue(new Error("network"));
    });

    it("stops loading and leaves the membership unknown", async () => {
      const { result } = renderHook(useOrganizationOnboardingState, { wrapper });
      await waitFor(() => expect(result.current.error).toEqual(new Error("network")));
      expect(result.current.state).toBeUndefined();
      expect(result.current.isLoading).toBe(false);
    });

    it("reports a paused retry while offline", async () => {
      onlineManager.setOnline(false);
      const { result } = renderHook(useOrganizationOnboardingState, { wrapper });
      await waitFor(() => expect(result.current.isPaused).toBe(true));
      expect(result.current.state).toBeUndefined();
      expect(result.current.isLoading).toBe(false);
      expect(result.current.error).toBeNull();
    });
  });
});
