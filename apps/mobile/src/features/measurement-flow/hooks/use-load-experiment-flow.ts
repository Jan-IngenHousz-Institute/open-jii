import { useWorkbookVersionQuery } from "~/features/experiments/hooks/use-experiment-flow-query";
import { useFlowSnapshotsStore } from "~/features/measurement-flow/stores/use-flow-snapshots-store";
import { useMeasurementFlowStore } from "~/features/measurement-flow/stores/use-measurement-flow-store";
import { hydrateFlowNodes } from "~/features/measurement-flow/utils/hydrate-flow-nodes";

import type { Experiment } from "@repo/api/domains/experiment/experiment.schema";
import { cellsToFlowGraph } from "@repo/api/transforms/cells-to-flow";

// Reads the workbook version an experiment pins and offers to load it as the
// flow. Opening an experiment must not touch the flow stores: another flow may
// be paused, and loading would reset it.
export function useLoadExperimentFlow({
  workbookId,
  workbookVersionId,
}: Pick<Experiment, "workbookId" | "workbookVersionId">): {
  isLoading: boolean;
  /** No connection and this version is not on the phone. */
  isPaused: boolean;
  error: unknown;
  isReady: boolean;
  /** Replaces the graph and snapshots in the flow stores with this experiment's. */
  load: () => void;
} {
  const { data, isLoading, isPaused, error } = useWorkbookVersionQuery(
    workbookId ?? undefined,
    workbookVersionId ?? undefined,
    // The page says in words what is wrong.
    { suppressToast: true },
  );

  // Derive the graph in document order (preserve branches; don't collapse to a
  // single path) and hydrate each node so scan + upload read offline off it.
  const load = () => {
    const cells = data?.cells;
    if (!cells || !workbookId || !workbookVersionId) return;
    const { nodes, edges } = cellsToFlowGraph(cells);
    useMeasurementFlowStore
      .getState()
      .setFlowGraph(
        hydrateFlowNodes(nodes, cells, data.entitySnapshots),
        edges,
        cells,
        workbookVersionId,
        workbookId,
      );
    // Persisted once here so a cold-start resume can re-attach the code offline
    // without the workbook-version query cache.
    useFlowSnapshotsStore.getState().setSnapshots(workbookVersionId, data.entitySnapshots);
  };

  return { isLoading, isPaused, error, isReady: !!data?.cells, load };
}
