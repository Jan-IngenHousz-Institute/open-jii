import { withPrincipal } from "@/hooks/principal-query-key";
import { orpc } from "@/lib/orpc";
import { createOrcidImportPreview, createOrcidImportRecord } from "@/test/factories";
import { server } from "@/test/msw/server";
import { createTestQueryClient, renderHook, waitFor } from "@/test/test-utils";
import { onlineManager } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";

import { useOrcidImport } from "./useOrcidImport";

const unreachable = {
  status: 503,
  body: {
    defined: false,
    code: "SERVICE_UNAVAILABLE",
    status: 503,
    message: "ORCID could not be reached",
    data: { code: "ORCID_UNAVAILABLE" },
  },
};

describe("useOrcidImport", () => {
  it("is reading, then ready with the preview", async () => {
    const preview = createOrcidImportPreview();
    server.mount(contract.users.getOrcidImport, { body: preview });

    const { result } = renderHook(() => useOrcidImport());

    expect(result.current.read).toEqual({ status: "reading" });
    await waitFor(() => expect(result.current.read).toEqual({ status: "ready", preview }));
  });

  it("is unreachable on ORCID's 503, and is not retried", async () => {
    const read = server.mount(contract.users.getOrcidImport, unreachable);
    // A client that retries by default, so only the hook's own setting keeps this to one.
    const queryClient = createTestQueryClient();
    queryClient.setDefaultOptions({
      queries: { ...queryClient.getDefaultOptions().queries, retry: 1, retryDelay: 0 },
    });

    const { result } = renderHook(() => useOrcidImport(), { queryClient });

    await waitFor(() => expect(result.current.read).toEqual({ status: "unreachable" }));
    expect(read.callCount).toBe(1);
  });

  it("is failed, not the earlier preview, when a re-read waits for the network", async () => {
    const preview = createOrcidImportPreview();
    const read = server.mount(contract.users.getOrcidImport, { body: preview });
    const { result } = renderHook(() => useOrcidImport());
    await waitFor(() => expect(result.current.read).toEqual({ status: "ready", preview }));

    onlineManager.setOnline(false);
    try {
      void result.current.refetch();
      await waitFor(() => expect(result.current.read).toEqual({ status: "failed" }));
      expect(read.callCount).toBe(1);
    } finally {
      onlineManager.setOnline(true);
    }
    await waitFor(() => expect(result.current.read).toEqual({ status: "ready", preview }));
    expect(read.callCount).toBe(2);
  });

  it("is failed on any other error, never an empty success", async () => {
    server.mount(contract.users.getOrcidImport, { status: 500, body: {} });

    const { result } = renderHook(() => useOrcidImport());

    await waitFor(() => expect(result.current.read).toEqual({ status: "failed" }));
  });

  it("reads afresh on mounting, never showing the copy it already holds", async () => {
    const queryClient = createTestQueryClient();
    const held = createOrcidImportPreview();
    const fresh = createOrcidImportPreview({
      record: createOrcidImportRecord({ bio: "A fresh biography." }),
    });
    queryClient.setQueryData(withPrincipal(orpc.users.getOrcidImport.queryKey(), undefined), held);
    const read = server.mount(contract.users.getOrcidImport, { body: fresh });

    const { result } = renderHook(() => useOrcidImport(), { queryClient });

    expect(result.current.read).toEqual({ status: "reading" });
    await waitFor(() => expect(result.current.read).toEqual({ status: "ready", preview: fresh }));
    expect(read.callCount).toBe(1);
  });

  it("shows a failure, not the copy it held, when the fresh read fails", async () => {
    const queryClient = createTestQueryClient();
    queryClient.setQueryData(
      withPrincipal(orpc.users.getOrcidImport.queryKey(), undefined),
      createOrcidImportPreview(),
    );
    server.mount(contract.users.getOrcidImport, unreachable);

    const { result } = renderHook(() => useOrcidImport(), { queryClient });

    await waitFor(() => expect(result.current.read).toEqual({ status: "unreachable" }));
  });
});
