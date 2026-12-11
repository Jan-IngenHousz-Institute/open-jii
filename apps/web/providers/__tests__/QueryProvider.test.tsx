import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { MutationMeta, QueryClient } from "@tanstack/react-query";
import { render, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { toast } from "@repo/ui/hooks/use-toast";

import { QueryProvider } from "../QueryProvider";

function useFailingMutation(meta?: MutationMeta) {
  return useMutation({ mutationFn: () => Promise.reject(new Error("boom")), meta });
}

function captureClient(): QueryClient {
  let captured: QueryClient | undefined;
  function Capture() {
    captured = useQueryClient();
    return null;
  }
  render(
    <QueryProvider>
      <Capture />
    </QueryProvider>,
  );
  if (!captured) {
    throw new Error("no query client was provided");
  }
  return captured;
}

describe("QueryProvider in the browser", () => {
  it("keeps one client for the whole session", () => {
    expect(captureClient()).toBe(captureClient());
  });

  it("treats data as fresh for 30 seconds", () => {
    expect(captureClient().getDefaultOptions().queries?.staleTime).toBe(30_000);
  });

  it("toasts a failed mutation", async () => {
    const { result } = renderHook(() => useFailingMutation(), { wrapper: QueryProvider });

    await expect(result.current.mutateAsync()).rejects.toThrow("boom");

    expect(toast).toHaveBeenCalledWith({ title: "Error", variant: "destructive" });
  });

  it("leaves a mutation that opts out of the error toast to its caller", async () => {
    const { result } = renderHook(() => useFailingMutation({ errorToast: false }), {
      wrapper: QueryProvider,
    });

    await expect(result.current.mutateAsync()).rejects.toThrow("boom");

    expect(toast).not.toHaveBeenCalled();
  });
});
