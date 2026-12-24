import { useRouter } from "expo-router";
import { teardownFlow } from "~/features/measurement-flow/services/flow-actions";

/**
 * Finish a flow: tear down all flow state and land on Recent Measurements.
 * `dismissTo` closes the flow over the tabs that are already there; a replace
 * would mount a second set of tabs.
 *
 * Call only AFTER the measurement/questions upload has been awaited —
 * teardownFlow() clears the `experimentId`/`scanResult` the upload reads.
 */
export function useFinishFlow() {
  const router = useRouter();
  return () => {
    teardownFlow();
    router.dismissTo("/recent-measurements");
  };
}
