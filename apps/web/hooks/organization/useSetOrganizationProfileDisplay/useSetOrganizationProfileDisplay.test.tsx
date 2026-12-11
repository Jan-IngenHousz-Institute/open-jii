import { orpc } from "@/lib/orpc";
import { server } from "@/test/msw/server";
import { createTestQueryClient, renderHook, waitFor } from "@/test/test-utils";
import { describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import { toast } from "@repo/ui/hooks/use-toast";

import { useSetOrganizationProfileDisplay } from "./useSetOrganizationProfileDisplay";

describe("useSetOrganizationProfileDisplay", () => {
  it("sends the flag for the organization and refreshes the caller's organizations", async () => {
    const spy = server.mount(contract.organizations.setOrganizationProfileDisplay, {
      body: { showOnProfile: true },
    });
    const queryClient = createTestQueryClient();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const onSuccess = vi.fn();

    const { result } = renderHook(() => useSetOrganizationProfileDisplay({ onSuccess }), {
      queryClient,
    });
    result.current.mutate({ id: "org-1", showOnProfile: true });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(spy.params.id).toBe("org-1");
    expect(spy.body).toEqual({ showOnProfile: true });
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: orpc.organizations.listMyOrganizations.key(),
    });
    expect(onSuccess).toHaveBeenCalledWith({ showOnProfile: true });
    expect(toast).not.toHaveBeenCalled();
  });

  it("shows its own toast on failure, then calls the caller's onError, and still refreshes", async () => {
    server.mount(contract.organizations.setOrganizationProfileDisplay, {
      status: 500,
      body: { message: "boom" },
    });
    const queryClient = createTestQueryClient();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const onError = vi.fn();

    const { result } = renderHook(() => useSetOrganizationProfileDisplay({ onError }), {
      queryClient,
    });
    result.current.mutate({ id: "org-1", showOnProfile: true });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(toast).toHaveBeenCalledWith({
      description: "settings.MemberOfCard.saveFailed",
      variant: "destructive",
    });
    expect(onError).toHaveBeenCalledOnce();
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: orpc.organizations.listMyOrganizations.key(),
    });
  });
});
