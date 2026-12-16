import type { QueryClient } from "@tanstack/react-query";
import * as SecureStore from "expo-secure-store";
import { teardownFlow } from "~/features/measurement-flow/services/flow-actions";
import { prefetchOfflineData } from "~/shared/composition/prefetch-offline-data";

const OWNER_KEY = "openjii_offline_data_owner";

/**
 * Saved lists carry no account in their keys, so an expired session would leave
 * them to whoever signs in next. Data without a recorded owner comes from an
 * older build and is kept, so upgrading offline does not empty the app.
 */
export function claimOfflineData(queryClient: QueryClient, userId: string): void {
  const owner = SecureStore.getItem(OWNER_KEY);
  if (owner === userId) return;

  if (owner) {
    teardownFlow();
    void queryClient.resetQueries();
    void prefetchOfflineData(queryClient, userId, { restart: true });
  }

  SecureStore.setItem(OWNER_KEY, userId);
}
