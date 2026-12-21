import type { PersistedClient, Persister } from "@tanstack/react-query-persist-client";
import * as SecureStore from "expo-secure-store";

const OWNER_KEY = "openjii_offline_data_owner";

export function offlineDataOwner(): string | null {
  return SecureStore.getItem(OWNER_KEY);
}

export function recordOfflineDataOwner(userId: string): void {
  SecureStore.setItem(OWNER_KEY, userId);
}

/**
 * The persister writes at most once a second, so a restart right after an
 * account switch can find the previous account's cache still on disk. Each save
 * is stamped with the owner when its state is taken, and another owner's is
 * dropped. A save without an owner comes from an older build and is kept.
 */
export function ownedPersister(persister: Persister): Persister {
  return {
    persistClient: (client) => {
      const owner = offlineDataOwner();
      const stamped = owner ? { ...client, owner } : client;
      return persister.persistClient(stamped);
    },
    restoreClient: async () => {
      const client = await persister.restoreClient();
      const owner = client && savedOwner(client);
      const isSavedByAnotherAccount = !!owner && owner !== offlineDataOwner();
      if (!isSavedByAnotherAccount) return client;

      await persister.removeClient();
      return undefined;
    },
    removeClient: () => persister.removeClient(),
  };
}

function savedOwner(client: PersistedClient): string | null {
  return "owner" in client && typeof client.owner === "string" ? client.owner : null;
}
