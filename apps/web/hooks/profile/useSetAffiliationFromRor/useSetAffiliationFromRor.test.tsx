import { orpc } from "@/lib/orpc";
import { createUserProfileResponse } from "@/test/factories";
import { server } from "@/test/msw/server";
import { createTestQueryClient, renderHook, waitFor } from "@/test/test-utils";
import { describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import { toast } from "@repo/ui/hooks/use-toast";

import { useSetAffiliationFromRor } from "./useSetAffiliationFromRor";

const failure = (status: number, code: string, appCode: string) => ({
  status,
  body: { defined: false, code, status, message: appCode, data: { code: appCode } },
});

const NAME = "Kwame Nkrumah University of Science and Technology";
const body = {
  rorId: "00cb23x68",
  shownName: NAME,
  expectedAffiliation: "Typed by hand",
  expectedAffiliationRor: null,
};

/** A cached query kept past the test client's zero retention, so its invalidation is seen. */
function seeded(key: readonly unknown[], data: unknown) {
  const queryClient = createTestQueryClient();
  queryClient.setQueryDefaults(key, { gcTime: Infinity });
  queryClient.setQueryData(key, data);
  return queryClient;
}

describe("useSetAffiliationFromRor", () => {
  it("sends the identifier and the name shown, says it saved, and refreshes the profile", async () => {
    const pick = server.mount(contract.users.setAffiliationFromRor, {
      body: { affiliation: NAME, affiliationRor: "00cb23x68" },
    });
    const profileKey = orpc.users.getUserProfile.queryKey({ input: { id: "user-1" } });
    const queryClient = seeded(profileKey, createUserProfileResponse());

    const { result } = renderHook(() => useSetAffiliationFromRor(), { queryClient });
    await result.current.mutateAsync(body);

    expect(pick.body).toEqual(body);
    await waitFor(() => expect(queryClient.getQueryState(profileKey)?.isInvalidated).toBe(true));
    expect(vi.mocked(toast)).toHaveBeenCalledWith({ description: "settings.saved" });
  });

  it.each([
    [
      "ROR could not be reached",
      failure(503, "SERVICE_UNAVAILABLE", "ROR_UNAVAILABLE"),
      "settings.ProfileInformationCard.affiliationPickUnreachable",
    ],
    [
      "ROR renamed the record",
      failure(409, "CONFLICT", "ROR_RECORD_CHANGED"),
      "settings.ProfileInformationCard.affiliationPickChanged",
    ],
    [
      "the affiliation was saved elsewhere since the editor opened",
      failure(409, "CONFLICT", "AFFILIATION_CHANGED"),
      "settings.saveConflict",
    ],
    [
      "anything else failed",
      { status: 500, body: {} },
      "settings.ProfileInformationCard.affiliationPickFailed",
    ],
  ])("toasts its own message when %s", async (_, answer, description) => {
    server.mount(contract.users.setAffiliationFromRor, answer);

    const { result } = renderHook(() => useSetAffiliationFromRor());
    await expect(result.current.mutateAsync(body)).rejects.toBeTruthy();

    await waitFor(() =>
      expect(vi.mocked(toast)).toHaveBeenCalledWith({ description, variant: "destructive" }),
    );
    expect(vi.mocked(toast)).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a renamed record", failure(409, "CONFLICT", "ROR_RECORD_CHANGED")],
    ["a record no longer active", failure(400, "BAD_REQUEST", "ROR_RECORD_NOT_ACTIVE")],
  ])("asks ROR again for the list after %s", async (_, answer) => {
    server.mount(contract.users.setAffiliationFromRor, answer);
    const searchKey = orpc.organizations.searchRorOrganizations.queryKey({
      input: { query: "kwame nkr" },
    });
    const queryClient = seeded(searchKey, { organizations: [] });

    const { result } = renderHook(() => useSetAffiliationFromRor(), { queryClient });
    await expect(result.current.mutateAsync(body)).rejects.toBeTruthy();

    await waitFor(() => expect(queryClient.getQueryState(searchKey)?.isInvalidated).toBe(true));
  });

  it("refreshes the profile after the affiliation was saved elsewhere", async () => {
    server.mount(
      contract.users.setAffiliationFromRor,
      failure(409, "CONFLICT", "AFFILIATION_CHANGED"),
    );
    const profileKey = orpc.users.getUserProfile.queryKey({ input: { id: "user-1" } });
    const queryClient = seeded(profileKey, createUserProfileResponse());

    const { result } = renderHook(() => useSetAffiliationFromRor(), { queryClient });
    await expect(result.current.mutateAsync(body)).rejects.toBeTruthy();

    await waitFor(() => expect(queryClient.getQueryState(profileKey)?.isInvalidated).toBe(true));
  });

  it("leaves the list alone after any other failure", async () => {
    server.mount(
      contract.users.setAffiliationFromRor,
      failure(503, "SERVICE_UNAVAILABLE", "ROR_UNAVAILABLE"),
    );
    const searchKey = orpc.organizations.searchRorOrganizations.queryKey({
      input: { query: "kwame nkr" },
    });
    const queryClient = seeded(searchKey, { organizations: [] });

    const { result } = renderHook(() => useSetAffiliationFromRor(), { queryClient });
    await expect(result.current.mutateAsync(body)).rejects.toBeTruthy();

    expect(queryClient.getQueryState(searchKey)?.isInvalidated).toBe(false);
  });
});
