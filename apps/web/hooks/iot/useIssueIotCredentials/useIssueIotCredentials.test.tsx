import { server } from "@/test/msw/server";
import { renderHook, waitFor, act } from "@/test/test-utils";
import { renderHook as renderHookWithoutProviders } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { QueryProvider } from "~/providers/QueryProvider";

import { contract } from "@repo/api/contract";
import { toast } from "@repo/ui/hooks/use-toast";

import { useIssueIotCredentials } from "./useIssueIotCredentials";

const CERT = {
  certificateId: "c1",
  certificateArn: "arn:c1",
  certificatePem: "PEM",
  publicKey: "PUB",
  privateKey: "KEY",
};

describe("useIssueIotCredentials", () => {
  it("issues and calls onSuccess with the credential bundle", async () => {
    server.mount(contract.iot.issueIotCredentials, { status: 201, body: CERT });
    const onSuccess = vi.fn();
    const { result } = renderHook(() => useIssueIotCredentials({ onSuccess }));

    act(() => {
      result.current.mutate({ deviceId: "d1" });
    });

    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalledWith(CERT);
    });
  });

  it("surfaces an error", async () => {
    server.mount(contract.iot.issueIotCredentials, { status: 400 });
    const { result } = renderHook(() => useIssueIotCredentials());

    act(() => {
      result.current.mutate({ deviceId: "d1" });
    });

    await waitFor(() => {
      expect(result.current.isError).toBe(true);
    });
  });

  it("leaves a refusal to the credentials card instead of the app-wide toast", async () => {
    server.mount(contract.iot.issueIotCredentials, { status: 400 });

    const { result } = renderHookWithoutProviders(() => useIssueIotCredentials(), {
      wrapper: QueryProvider,
    });

    await expect(result.current.mutateAsync({ deviceId: "dev-1" })).rejects.toBeDefined();
    expect(toast).not.toHaveBeenCalled();
  });
});
