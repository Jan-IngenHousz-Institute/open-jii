import { orpc } from "@/lib/orpc";
import { createOrcidImportRecord, createUserProfileResponse } from "@/test/factories";
import { server } from "@/test/msw/server";
import { createTestQueryClient, renderHook, waitFor } from "@/test/test-utils";
import { describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import { toast } from "@repo/ui/hooks/use-toast";

import { useImportFromOrcid } from "./useImportFromOrcid";

const failure = (status: number, code: string, appCode: string) => ({
  status,
  body: { defined: false, code, status, message: appCode, data: { code: appCode } },
});

const body = { fields: ["bio" as const], shown: createOrcidImportRecord() };

describe("useImportFromOrcid", () => {
  it("refreshes the profile on success", async () => {
    server.mount(contract.users.importFromOrcid, {
      body: { importedAt: "2026-12-15T10:00:00.000Z", fields: ["bio"] },
    });
    const queryClient = createTestQueryClient();
    const profileKey = orpc.users.getUserProfile.queryKey({ input: { id: "user-1" } });
    queryClient.setQueryData(profileKey, createUserProfileResponse());

    const { result } = renderHook(() => useImportFromOrcid(), { queryClient });
    await result.current.mutateAsync(body);

    await waitFor(() => expect(queryClient.getQueryState(profileKey)?.isInvalidated).toBe(true));
    expect(vi.mocked(toast)).not.toHaveBeenCalled();
  });

  it.each([
    [
      "ORCID could not be reached",
      failure(503, "SERVICE_UNAVAILABLE", "ORCID_UNAVAILABLE"),
      "settings.OrcidImport.importUnreachable",
    ],
    ["a list changed elsewhere", failure(409, "CONFLICT", "CONFLICT"), "settings.saveConflict"],
    ["any other failure", { status: 500, body: {} }, "settings.OrcidImport.importFailed"],
  ])("toasts its own message when %s", async (_, answer, description) => {
    server.mount(contract.users.importFromOrcid, answer);

    const { result } = renderHook(() => useImportFromOrcid());
    await expect(result.current.mutateAsync(body)).rejects.toBeTruthy();

    await waitFor(() =>
      expect(vi.mocked(toast)).toHaveBeenCalledWith({ description, variant: "destructive" }),
    );
    expect(vi.mocked(toast)).toHaveBeenCalledTimes(1);
  });

  it("leaves a changed record to the dialog", async () => {
    server.mount(contract.users.importFromOrcid, failure(409, "CONFLICT", "ORCID_RECORD_CHANGED"));

    const { result } = renderHook(() => useImportFromOrcid());
    await expect(result.current.mutateAsync(body)).rejects.toBeTruthy();

    expect(vi.mocked(toast)).not.toHaveBeenCalled();
  });
});
