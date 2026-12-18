import { onlineManager, useIsRestoring, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { useSession } from "~/features/auth/hooks/use-session";
import {
  flowStoresHydrated,
  onFlowStoresHydration,
} from "~/features/measurement-flow/stores/flow-rehydration-guard";
import { claimOfflineData } from "~/shared/composition/claim-offline-data";
import { ensureDeviceRegistered } from "~/shared/composition/ensure-device-registered";
import { prefetchOfflineData } from "~/shared/composition/prefetch-offline-data";
import { useAppState } from "~/shared/ui/hooks/use-app-state";

/**
 * Re-runs the offline prefetch on reconnect/foreground so a precache left
 * incomplete at login heals without a re-login. Throttled + deduped downstream.
 */
export function useOfflineDataSync(): void {
  const queryClient = useQueryClient();
  const { user } = useSession();
  // Via a ref so the always-on subscriptions don't re-bind on session identity change.
  const userIdRef = useRef(user?.id);
  userIdRef.current = user?.id;

  // Clearing before the saved cache and open measurement have loaded would let
  // them load right back in.
  const isRestoring = useIsRestoring();
  const isFlowRestored = useSyncExternalStore(onFlowStoresHydration, flowStoresHydrated);
  useEffect(() => {
    if (!isRestoring && isFlowRestored && user?.id) {
      claimOfflineData(queryClient, user.id);
    }
  }, [queryClient, isRestoring, isFlowRestored, user?.id]);

  useEffect(
    () =>
      onlineManager.subscribe(() => {
        if (onlineManager.isOnline() && userIdRef.current) {
          void prefetchOfflineData(queryClient, userIdRef.current, { throttle: true });
          void ensureDeviceRegistered({ throttle: true });
        }
      }),
    [queryClient],
  );

  useAppState((next) => {
    if (next === "active" && onlineManager.isOnline() && userIdRef.current) {
      void prefetchOfflineData(queryClient, userIdRef.current, { throttle: true });
      void ensureDeviceRegistered({ throttle: true });
    }
  });
}

/** Mounts {@link useOfflineDataSync} as an always-on, render-free service. */
export function OfflineDataSync(): null {
  useOfflineDataSync();
  return null;
}
