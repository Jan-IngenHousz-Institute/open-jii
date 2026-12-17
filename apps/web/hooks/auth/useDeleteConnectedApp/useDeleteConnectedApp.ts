"use client";

import { usePrincipal } from "@/components/auth/principal-context";
import { connectedAppsOptions } from "@/hooks/auth/useConnectedApps/useConnectedApps";
import { onlineManager, useMutation, useQueryClient } from "@tanstack/react-query";
import { withPrincipal } from "~/hooks/principal-query-key";
import { orpc } from "~/lib/orpc";

import { authClient } from "@repo/auth/client";

async function deleteConsent(id: string) {
  const { error } = await authClient.oauth2.deleteConsent({ id });
  if (!error) return;
  if (
    error.status === 404 &&
    "error" in error &&
    error.error === "not_found" &&
    "error_description" in error &&
    error.error_description === "no consent"
  )
    return;
  throw new Error("Could not disconnect the app");
}

export function useDeleteConnectedApp(id: string) {
  const { userId } = usePrincipal();
  const client = useQueryClient();
  const options = connectedAppsOptions(userId);
  const { queryKey } = options;
  const mutationKey = [...queryKey, "delete", id];
  const mutation = useMutation({
    mutationKey,
    meta: { errorToast: false },
    // Never queue a destructive action for a later reconnect.
    networkMode: "always",
    mutationFn: async () => {
      if (!userId || !onlineManager.isOnline()) throw new Error("Cannot disconnect now");
      try {
        await deleteConsent(id);
      } catch (error) {
        // A lost response can mean the server removed the approval. Do not join
        // a paused list read or leave the dialog waiting for a retry on reconnect.
        if (!onlineManager.isOnline()) throw error;
        await client.cancelQueries({ queryKey });
        if (!client.getQueryCache().find({ queryKey, type: "active" })) throw error;
        const apps = await client.fetchQuery({
          ...options,
          networkMode: "always",
          retry: false,
          staleTime: 0,
        });
        if (!apps || apps.some((app) => app.id === id)) throw error;
      }
    },
    onSuccess: async () => {
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, (apps) => apps?.filter((app) => app.id !== id));
      void client.invalidateQueries({
        queryKey: withPrincipal(
          orpc.agentChanges.listDisconnectedApps.queryKey({ input: {} }),
          userId,
        ),
      });
    },
  });

  function disconnect() {
    // The mutation cache sees a second activation before the button rerenders.
    if (!client.isMutating({ mutationKey })) mutation.mutate();
  }

  return {
    disconnect,
    isPending: mutation.isPending,
    error: mutation.error,
    reset: mutation.reset,
  };
}
