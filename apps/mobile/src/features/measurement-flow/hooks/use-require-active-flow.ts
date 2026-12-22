import { useRouter } from "expo-router";
import { useEffect } from "react";
import {
  flowStoresHydrated,
  onFlowStoresHydration,
} from "~/features/measurement-flow/stores/flow-rehydration-guard";
import { useMeasurementFlowStore } from "~/features/measurement-flow/stores/use-measurement-flow-store";

/**
 * Sends the flow screen to the Measure page when it opens without a flow, e.g.
 * from an old openjii://measurement-flow link. Checked once, after the stores
 * have loaded: finishing or discarding later does its own navigation.
 */
export function useRequireActiveFlow(): void {
  const router = useRouter();

  useEffect(() => {
    let isChecked = false;
    const check = () => {
      if (isChecked || !flowStoresHydrated()) return;
      isChecked = true;
      if (!useMeasurementFlowStore.getState().experimentId) router.dismissTo("/measure");
    };
    const unsubscribe = onFlowStoresHydration(check);
    check();
    return unsubscribe;
  }, [router]);
}
