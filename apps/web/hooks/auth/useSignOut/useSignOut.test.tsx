import {
  ListDepartureProvider,
  useListDeparture,
} from "@/components/navigation/list-departure/list-departure";
import { myJoinRequestQueryKey } from "@/hooks/experiment/join-request/useMyJoinRequest/useMyJoinRequest";
import { experimentAccessQueryKey } from "@/hooks/experiment/useExperimentAccess/experiment-access-query";
import { myOrganizationInvitationsQueryKey } from "@/hooks/organization/organization-cache";
import { withPrincipal } from "@/hooks/principal-query-key";
import {
  collaboratorsQueryKey,
  granteeOrganizationsQueryKey,
} from "@/hooks/sharing/sharing-query-keys";
import { invitationsQueryKey } from "@/hooks/user-invitation/useUserInvitations/useUserInvitations";
import { lists, orpc } from "@/lib/orpc";
import {
  createAccountInfo,
  createExperimentAccess,
  createLinkedAccount,
  createOAuthApproval,
  createPasskey,
  createSearchResult,
  createSession,
  createUseSessionResult,
} from "@/test/factories";
import { render, fireEvent, screen, waitFor } from "@/test/test-utils";
import { renderHook, createTestQueryClient } from "@/test/test-utils";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACCOUNT_INFO_KEY } from "~/hooks/auth/useAccountInfo/useAccountInfo";
import { API_KEYS_KEY } from "~/hooks/auth/useApiKeys/useApiKeys";
import { connectedAppsKey } from "~/hooks/auth/useConnectedApps/useConnectedApps";
import { LINKED_ACCOUNTS_KEY } from "~/hooks/auth/useLinkedAccounts/useLinkedAccounts";
import { PASSKEYS_KEY, usePasskeys } from "~/hooks/auth/usePasskeys/usePasskeys";
import { useSignInMethods } from "~/hooks/auth/useSignInMethods/useSignInMethods";

import { authClient, useSession } from "@repo/auth/client";

import { useSignOut } from "./useSignOut";

describe("useSignOut", () => {
  it("flushes the list before signing out can invalidate the platform layout", async () => {
    const flush = vi.fn();
    vi.mocked(authClient.signOut).mockImplementationOnce(() => {
      expect(flush).toHaveBeenCalledOnce();
      return Promise.resolve({ data: { success: true }, error: null });
    });
    function Probe() {
      const departure = useListDeparture();
      const signOut = useSignOut();
      useEffect(() => departure?.register(flush), [departure]);
      return <button onClick={() => signOut.mutate()}>Sign out</button>;
    }
    render(
      <ListDepartureProvider>
        <Probe />
      </ListDepartureProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(authClient.signOut).toHaveBeenCalledOnce());
  });

  it("signs out and clears session cache", async () => {
    vi.mocked(authClient.signOut).mockResolvedValue({ data: { success: true }, error: null });

    const queryClient = createTestQueryClient();
    queryClient.setQueryData(["auth", "session"], { user: { id: "1" } });

    const { result } = renderHook(() => useSignOut(), { queryClient });
    await result.current.mutateAsync();

    expect(authClient.signOut).toHaveBeenCalled();
    expect(queryClient.getQueryData(["auth", "session"])).toBeNull();
  });

  it("drops every authorization-sensitive cache", async () => {
    vi.mocked(authClient.signOut).mockResolvedValue({ data: { success: true }, error: null });

    const queryClient = createTestQueryClient();
    const grantsKey = collaboratorsQueryKey("user-a", "macro", "macro-1");
    const orgsKey = granteeOrganizationsQueryKey("user-a", undefined);
    const invitationsKey = invitationsQueryKey("user-a", "experiment", "exp-1");
    const accessKey = experimentAccessQueryKey("user-a", "exp-1");
    const joinRequestKey = myJoinRequestQueryKey("user-a", "exp-1");
    const deletionBlockersKey = orpc.users.getDeletionBlockers.queryKey({
      input: { id: "user-a" },
    });
    const globalSearchKey = orpc.search.globalSearch.queryKey({
      input: { query: "photosynthesis", limit: 20 },
    });
    const myInvitationsKey = myOrganizationInvitationsQueryKey("user-a");
    queryClient.setQueryData(grantsKey, []);
    queryClient.setQueryData(orgsKey, []);
    queryClient.setQueryData(invitationsKey, []);
    queryClient.setQueryData(accessKey, createExperimentAccess({ isAdmin: true }));
    queryClient.setQueryData(joinRequestKey, {
      id: "request-a",
      experimentId: "exp-1",
      user: {
        id: "user-a",
        firstName: "User",
        lastName: "A",
        email: "user-a@example.com",
        avatarUrl: null,
      },
      message: null,
      status: "pending",
      decidedBy: null,
      decidedAt: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    queryClient.setQueryData(deletionBlockersKey, { resources: [], organizations: [] });
    queryClient.setQueryData(globalSearchKey, {
      results: [
        createSearchResult({
          type: "organization",
          id: "org-1",
          title: "Private Lab",
          meta: "research_institute",
        }),
      ],
    });
    queryClient.setQueryData(myInvitationsKey, [{ id: "invitation-1" }]);

    const { result } = renderHook(() => useSignOut(), { queryClient });
    await result.current.mutateAsync();

    // The principal in the key already stops the next user reading these; this
    // makes sure the signed-out user's data does not linger either — invitee
    // emails and resolved capabilities included.
    expect(queryClient.getQueryData(grantsKey)).toBeUndefined();
    expect(queryClient.getQueryData(orgsKey)).toBeUndefined();
    expect(queryClient.getQueryData(invitationsKey)).toBeUndefined();
    expect(queryClient.getQueryData(accessKey)).toBeUndefined();
    expect(queryClient.getQueryData(joinRequestKey)).toBeUndefined();
    expect(queryClient.getQueryData(deletionBlockersKey)).toBeUndefined();
    expect(queryClient.getQueryData(globalSearchKey)).toBeUndefined();
    // Better Auth reads only get invalidated with the rest of the `auth` namespace,
    // which leaves their data in place; the organizations that invited this account
    // are removed outright.
    expect(queryClient.getQueryData(myInvitationsKey)).toBeUndefined();
  });

  it("drops the signed-out person's linked accounts, their profiles, their passkeys and their API keys", async () => {
    vi.mocked(authClient.signOut).mockResolvedValue({ data: { success: true }, error: null });
    const queryClient = createTestQueryClient();
    const accountsKey = withPrincipal(LINKED_ACCOUNTS_KEY, "user-a");
    const accountInfoKey = [...ACCOUNT_INFO_KEY, "github-row"];
    const passkeysKey = withPrincipal(PASSKEYS_KEY, "user-a");
    const apiKeysKey = withPrincipal(API_KEYS_KEY, "user-a");
    queryClient.setQueryData(accountsKey, [createLinkedAccount()]);
    queryClient.setQueryData(accountInfoKey, createAccountInfo());
    queryClient.setQueryData(passkeysKey, [createPasskey()]);
    queryClient.setQueryData(apiKeysKey, { apiKeys: [{ id: "k1", name: "CI key" }], total: 1 });

    const { result } = renderHook(() => useSignOut(), { queryClient });
    await result.current.mutateAsync();

    expect(queryClient.getQueryData(accountsKey)).toBeUndefined();
    expect(queryClient.getQueryData(accountInfoKey)).toBeUndefined();
    expect(queryClient.getQueryData(passkeysKey)).toBeUndefined();
    expect(queryClient.getQueryData(apiKeysKey)).toBeUndefined();
  });

  it("cancels a connected-apps request and evicts the family's cached approvals on sign-out", async () => {
    vi.mocked(authClient.signOut).mockResolvedValue({ data: { success: true }, error: null });
    const queryClient = createTestQueryClient();
    const cachedKey = connectedAppsKey("user-a");
    const pendingKey = connectedAppsKey("user-b");
    queryClient.setQueryData(cachedKey, [createOAuthApproval({ userId: "user-a" })]);
    const started = Promise.withResolvers<AbortSignal>();
    const reply = Promise.withResolvers<unknown[]>();
    const pending = queryClient.fetchQuery({
      queryKey: pendingKey,
      queryFn: ({ signal }) => {
        started.resolve(signal);
        return reply.promise;
      },
    });
    const cancelled = expect(pending).rejects.toMatchObject({ name: "Error" });
    const signal = await started.promise;

    const { result } = renderHook(() => useSignOut(), { queryClient });
    await result.current.mutateAsync();
    reply.resolve([]);
    await cancelled;
    expect(signal.aborted).toBe(true);
    expect(queryClient.getQueryState(cachedKey)).toBeUndefined();
    expect(queryClient.getQueryState(pendingKey)).toBeUndefined();
  });

  it("drops the resource detail and list caches, which carry no principal at all", async () => {
    vi.mocked(authClient.signOut).mockResolvedValue({ data: { success: true }, error: null });

    const queryClient = createTestQueryClient();
    // Keyed by the resource alone, yet each response carries private content and
    // the asking user's own `capabilities`. Left behind, the next person to sign in
    // on this browser reads them as a settled answer meant for them.
    const detailKeys = [
      orpc.macros.getMacro.queryKey({ input: { id: "macro-1" } }),
      orpc.protocols.getProtocol.queryKey({ input: { id: "protocol-1" } }),
      orpc.workbooks.getWorkbook.queryKey({ input: { id: "workbook-1" } }),
      orpc.iot.getIotDevice.queryKey({ input: { deviceId: "device-1" } }),
      orpc.experiments.getExperiment.queryKey({ input: { id: "exp-1" } }),
    ];
    const listKeys = [
      lists.macros.listMacros.key(),
      lists.protocols.listProtocols.key(),
      lists.workbooks.listWorkbooks.key(),
      lists.iot.listIotDevices.key(),
      lists.experiments.listExperiments.key(),
    ];
    for (const key of [...detailKeys, ...listKeys]) {
      queryClient.setQueryData(key, { secret: "user-a only" });
    }

    const { result } = renderHook(() => useSignOut(), { queryClient });
    await result.current.mutateAsync();

    for (const key of [...detailKeys, ...listKeys]) {
      expect(queryClient.getQueryData(key)).toBeUndefined();
    }
  });

  describe("while the person's sign-in methods are on screen", () => {
    beforeEach(() => {
      vi.mocked(authClient.signOut).mockResolvedValue({ data: { success: true }, error: null });
      vi.mocked(useSession).mockReturnValue(createUseSessionResult({ data: createSession() }));
    });

    afterEach(() => {
      vi.mocked(useSession).mockReturnValue(createUseSessionResult());
    });

    it("does not ask for the passkeys again on the way out", async () => {
      const { result } = renderHook(() => {
        usePasskeys();
        return useSignOut();
      });
      await waitFor(() => expect(authClient.passkey.listUserPasskeys).toHaveBeenCalledOnce());

      await result.current.mutateAsync();

      expect(authClient.passkey.listUserPasskeys).toHaveBeenCalledOnce();
    });

    it("asks for neither the passkeys nor the accounts once the session has ended", async () => {
      const { result, rerender } = renderHook(() => {
        useSignInMethods();
        return useSignOut();
      });
      await waitFor(() => expect(authClient.passkey.listUserPasskeys).toHaveBeenCalledOnce());
      await waitFor(() => expect(authClient.listAccounts).toHaveBeenCalledOnce());

      await result.current.mutateAsync();
      vi.mocked(useSession).mockReturnValue(createUseSessionResult());
      rerender();

      expect(authClient.passkey.listUserPasskeys).toHaveBeenCalledOnce();
      expect(authClient.listAccounts).toHaveBeenCalledOnce();
    });
  });
});
