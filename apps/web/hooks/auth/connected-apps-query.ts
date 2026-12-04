import { queryOptions } from "@tanstack/react-query";
import type { QueryClient, QueryFilters } from "@tanstack/react-query";
import { unwrapAuthResult } from "~/hooks/organization/auth-organization-result";

import { authClient } from "@repo/auth/client";

const CONNECTED_APPS_KEY = ["auth", "connected-apps"] as const;

export function connectedAppsKey(userId?: string) {
  return [...CONNECTED_APPS_KEY, userId] as const;
}

export function clearConnectedAppsCache(queryClient: QueryClient, keepUserId?: string) {
  const filters: QueryFilters = {
    queryKey: CONNECTED_APPS_KEY,
    predicate: (query) => keepUserId === undefined || query.queryKey[2] !== keepUserId,
  };
  void queryClient.cancelQueries(filters);
  queryClient.removeQueries(filters);
}

async function loadAppName(clientId: string, signal: AbortSignal) {
  try {
    const response = await authClient.oauth2.publicClient({
      query: { client_id: clientId },
      fetchOptions: { signal },
    });
    const name = response.data?.client_name?.trim();
    return name === "" ? undefined : name;
  } catch {
    return undefined;
  }
}

async function listConnectedApps(userId: string, signal: AbortSignal) {
  const approvals =
    unwrapAuthResult(await authClient.oauth2.getConsents({ fetchOptions: { signal } })) ?? [];
  signal.throwIfAborted();
  if (approvals.some((approval) => approval.userId !== userId)) {
    throw new Error("Connected app approvals belong to a different account");
  }
  return Promise.all(
    approvals.map(async ({ id, clientId, scopes, createdAt }) => ({
      id,
      scopes,
      createdAt,
      name: await loadAppName(clientId, signal),
    })),
  );
}

export function connectedAppsOptions(userId: string) {
  return queryOptions({
    queryKey: connectedAppsKey(userId),
    queryFn: ({ signal }) => listConnectedApps(userId, signal),
    gcTime: 0,
    retry: false,
    networkMode: "always",
  });
}
