"use client";

import { usePrincipal } from "@/components/auth/principal-context";
import { unwrapAuthResult } from "@/hooks/organization/auth-organization-result";
import { withPrincipal } from "@/hooks/principal-query-key";
import { queryOptions, useQuery } from "@tanstack/react-query";

import { authClient } from "@repo/auth/client";
import { oauthConsentPageSize } from "@repo/auth/mcp";

export const CONNECTED_APPS_KEY = ["auth", "connected-apps"] as const;

export function connectedAppsKey(userId: string | undefined) {
  return withPrincipal(CONNECTED_APPS_KEY, userId);
}

async function listConnectedApps(userId: string, signal: AbortSignal) {
  const approvals = [];
  let after: string | undefined;
  for (;;) {
    const response = await authClient.oauth2.getConsents({
      fetchOptions: { signal, query: after ? { after } : undefined },
    });
    signal.throwIfAborted();
    if (response.error?.status === 401 || response.error?.status === 403) return null;
    const page = unwrapAuthResult(response) ?? [];
    // Another tab can switch the cookie before the principal changes. Replace stale
    // data on an ownership mismatch, even on a later page of the response.
    if (page.some((approval) => approval.userId !== userId)) return null;
    if (page.some(({ id }) => after && id <= after)) {
      throw new Error("Connected app approvals did not advance to the next page");
    }
    approvals.push(...page);
    if (page.length < oauthConsentPageSize) break;
    after = page[page.length - 1].id;
  }
  return approvals.map((approval) => ({
    id: approval.id,
    clientId: approval.clientId,
    scopes: approval.scopes,
    writesEnabled: !("writesEnabled" in approval) || approval.writesEnabled === true,
    createdAt: approval.createdAt,
    name:
      "appName" in approval && typeof approval.appName === "string"
        ? approval.appName.replace(/\p{Bidi_Control}/gu, "").trim() || undefined
        : undefined,
  }));
}

export type ConnectedApp = NonNullable<Awaited<ReturnType<typeof listConnectedApps>>>[number];

export function connectedAppsOptions(userId: string | undefined) {
  return queryOptions({
    queryKey: connectedAppsKey(userId),
    queryFn: ({ signal }) => (userId ? listConnectedApps(userId, signal) : null),
  });
}

export function useConnectedApps() {
  const { userId, isPending } = usePrincipal();
  const apps = useQuery({ ...connectedAppsOptions(userId), enabled: !!userId });
  if (userId) return apps;

  // A disabled query stays pending even after the session lookup fails.
  return {
    data: undefined,
    isPending,
    isFetching: isPending,
    refetch: () => authClient.$store.notify("$sessionSignal"),
  };
}
