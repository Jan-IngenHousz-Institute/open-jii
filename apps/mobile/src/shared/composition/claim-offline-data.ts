import type { Query, QueryClient } from "@tanstack/react-query";
import { teardownFlow } from "~/features/measurement-flow/services/flow-actions";
import { prefetchOfflineData } from "~/shared/composition/prefetch-offline-data";
import { offlineDataOwner, recordOfflineDataOwner } from "~/shared/ui/offline-data-owner";

/**
 * Saved lists carry no account in their keys, so an expired session would leave
 * them to whoever signs in next. Data without a recorded owner comes from an
 * older build and is kept, so upgrading offline does not empty the app.
 */
export function claimOfflineData(queryClient: QueryClient, userId: string): void {
  const owner = offlineDataOwner();
  if (owner === userId) return;

  if (owner) {
    teardownFlow();
    void queryClient.resetQueries({ predicate: isAccountData });
    void prefetchOfflineData(queryClient, userId, { restart: true });
  }

  recordOfflineDataOwner(userId);
}

// CMS content, such as the update rule the app must still enforce offline, is the
// same for every account.
function isAccountData(query: Query): boolean {
  return query.queryKey[0] !== "contentful";
}
