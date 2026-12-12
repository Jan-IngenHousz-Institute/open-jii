import { queryOptions } from "@tanstack/react-query";
import type { QueryClient, QueryFilters } from "@tanstack/react-query";
import { unwrapAuthResult } from "~/hooks/organization/auth-organization-result";

import { authClient } from "@repo/auth/client";
import { oauthConsentPageSize } from "@repo/auth/mcp";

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

async function listConnectedApps(userId: string, signal: AbortSignal) {
  async function loadPage(after?: string) {
    const approvals =
      unwrapAuthResult(
        await authClient.oauth2.getConsents({
          fetchOptions: { signal, query: after ? { after } : undefined },
        }),
      ) ?? [];
    signal.throwIfAborted();
    if (approvals.some((approval) => approval.userId !== userId)) {
      throw new Error("Connected app approvals belong to a different account");
    }
    return approvals;
  }

  let page = await loadPage();
  const approvals = [...page];
  while (page.length === oauthConsentPageSize) {
    const after = page[page.length - 1].id;
    page = await loadPage(after);
    if (page.some(({ id }) => id <= after)) {
      throw new Error("Connected app approvals did not advance to the next page");
    }
    approvals.push(...page);
  }
  return approvals.map((approval) => ({
    id: approval.id,
    clientId: approval.clientId,
    scopes: approval.scopes,
    createdAt: approval.createdAt,
    name:
      "appName" in approval && typeof approval.appName === "string"
        ? approval.appName.replace(/\p{Bidi_Control}/gu, "").trim() || undefined
        : undefined,
  }));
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
