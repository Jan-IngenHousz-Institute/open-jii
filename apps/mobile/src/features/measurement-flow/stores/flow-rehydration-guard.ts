import { useFlowAnswersStore } from "~/features/measurement-flow/stores/use-flow-answers-store";
import { useFlowSnapshotsStore } from "~/features/measurement-flow/stores/use-flow-snapshots-store";
import { useMeasurementFlowStore } from "~/features/measurement-flow/stores/use-measurement-flow-store";

export function flowStoresHydrated(): boolean {
  return (
    useMeasurementFlowStore.persist.hasHydrated() &&
    useFlowAnswersStore.persist.hasHydrated() &&
    useFlowSnapshotsStore.persist.hasHydrated()
  );
}

export function onFlowStoresHydration(onChange: () => void): () => void {
  const unsubFlow = useMeasurementFlowStore.persist.onFinishHydration(onChange);
  const unsubAnswers = useFlowAnswersStore.persist.onFinishHydration(onChange);
  const unsubSnapshots = useFlowSnapshotsStore.persist.onFinishHydration(onChange);
  return () => {
    unsubFlow();
    unsubAnswers();
    unsubSnapshots();
  };
}

// The flow stores persist under separate AsyncStorage keys, so a kill between
// their writes can leave orphaned answers or snapshots with no active flow.
// Once ALL have hydrated, enforce the invariant: no experimentId means no
// answer history and no stored snapshots. Mounted once at app boot; returns an
// unsubscribe fn.
export function installFlowRehydrationGuard(): () => void {
  const check = () => {
    if (!flowStoresHydrated()) {
      return;
    }
    const { experimentId } = useMeasurementFlowStore.getState();
    if (experimentId) return;
    const answers = useFlowAnswersStore.getState();
    if (answers.answersHistory.length > 0) {
      answers.clearHistory();
    }
    const snapshots = useFlowSnapshotsStore.getState();
    if (snapshots.workbookVersionId) {
      snapshots.clear();
    }
  };

  const unsubscribe = onFlowStoresHydration(check);
  check();
  return unsubscribe;
}
