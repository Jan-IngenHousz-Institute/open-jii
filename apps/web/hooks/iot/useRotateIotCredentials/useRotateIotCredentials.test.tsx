import { server } from "@/test/msw/server";
import { renderHook, waitFor, act } from "@/test/test-utils";
import { renderHook as renderHookWithoutProviders } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { QueryProvider } from "~/providers/QueryProvider";

import { contract } from "@repo/api/contract";
import { toast } from "@repo/ui/hooks/use-toast";

import { useRotateIotCredentials } from "./useRotateIotCredentials";

const CERT = {
  certificateId: "c2",
  certificateArn: "arn:c2",
  certificatePem: "PEM2",
  publicKey: "PUB2",
  privateKey: "KEY2",
};

describe("useRotateIotCredentials", () => {
  it("rotates and calls onSuccess with the new bundle", async () => {
    server.mount(contract.iot.rotateIotCredentials, { status: 201, body: CERT });
    const onSuccess = vi.fn();
    const { result } = renderHook(() => useRotateIotCredentials({ onSuccess }));

    act(() => {
      result.current.mutate({ deviceId: "d1" });
    });

    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalledWith(CERT);
    });
  });

  it("surfaces an error", async () => {
    server.mount(contract.iot.rotateIotCredentials, { status: 400 });
    const { result } = renderHook(() => useRotateIotCredentials());

    act(() => {
      result.current.mutate({ deviceId: "d1" });
    });

    await waitFor(() => {
      expect(result.current.isError).toBe(true);
    });
  });

  it("leaves a failure to its caller instead of the app-wide toast", async () => {
    server.mount(contract.iot.rotateIotCredentials, { status: 400 });

    const { result } = renderHookWithoutProviders(() => useRotateIotCredentials(), {
      wrapper: QueryProvider,
    });

    await expect(result.current.mutateAsync({ deviceId: "dev-1" })).rejects.toBeDefined();
    expect(toast).not.toHaveBeenCalled();
  });
});
