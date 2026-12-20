import { orpc } from "@/lib/orpc";
import { server } from "@/test/msw/server";
import { act, renderHook, waitFor } from "@/test/test-utils";
import { QueryClient } from "@tanstack/react-query";
import { renderHook as renderHookWithoutProviders } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { QueryProvider } from "~/providers/QueryProvider";

import { contract } from "@repo/api/contract";
import { toast } from "@repo/ui/hooks/use-toast";

import { useTransferResourceOrganization } from "./useTransferResourceOrganization";

const DEVICE_ID = "aaaaaaaa-0000-4000-8000-000000000001";
const TARGET_ID = "bbbbbbbb-0000-4000-8000-000000000002";

const move = { resourceType: "device" as const, id: DEVICE_ID, targetOrganizationId: TARGET_ID };

describe("useTransferResourceOrganization", () => {
  it("refreshes the device lists and what a moved device leaves behind", async () => {
    server.mount(contract.sharing.transferResourceOrganization, {
      body: { resourceType: "device", resourceId: DEVICE_ID, organizationId: TARGET_ID },
    });
    const queryClient = new QueryClient();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    const { result } = renderHook(() => useTransferResourceOrganization(), { queryClient });

    act(() => {
      result.current.mutate(move);
    });

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });

    for (const queryKey of [
      orpc.iot.getIotDevice.key(),
      orpc.iot.listIotDevices.key(),
      orpc.iot.listDeviceExperiments.key(),
      orpc.experiments.listExperimentDevices.key(),
      orpc.iot.listIotDeviceGroupMembers.key(),
      orpc.organizations.listOrganizationResources.key(),
    ]) {
      expect(invalidate).toHaveBeenCalledWith({ queryKey });
    }
  });

  it("leaves a refusal to the dialog instead of the app-wide toast", async () => {
    server.mount(contract.sharing.transferResourceOrganization, { status: 403 });

    const { result } = renderHookWithoutProviders(() => useTransferResourceOrganization(), {
      wrapper: QueryProvider,
    });

    await expect(result.current.mutateAsync(move)).rejects.toBeDefined();
    expect(toast).not.toHaveBeenCalled();
  });
});
