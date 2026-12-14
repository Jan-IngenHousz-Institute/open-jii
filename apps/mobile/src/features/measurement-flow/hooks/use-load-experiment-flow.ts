import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { useWorkbookVersionQuery } from "~/features/experiments/hooks/use-experiment-flow-query";
import { useFlowSnapshotsStore } from "~/features/measurement-flow/stores/use-flow-snapshots-store";
import { useMeasurementFlowStore } from "~/features/measurement-flow/stores/use-measurement-flow-store";
import { hydrateFlowNodes } from "~/features/measurement-flow/utils/hydrate-flow-nodes";
import { lists } from "~/shared/api/list-queries";

import { listItems } from "@repo/api/shared/listing";
import { cellsToFlowGraph } from "@repo/api/transforms/cells-to-flow";

// Loads an experiment's workbook flow into the store: fetch the workbook version
// and derive the graph locally via cellsToFlowGraph (cells kept for branch eval).
// Every experiment is workbook-backed; one without a workbook surfaces an error.
export function useLoadExperimentFlow(experimentId: string | undefined): {
  isLoading: boolean;
  error: unknown;
  isReady: boolean;
} {
  const setFlowGraph = useMeasurementFlowStore((s) => s.setFlowGraph);
  const setFlowNodes = useMeasurementFlowStore((s) => s.setFlowNodes);
  const setSnapshots = useFlowSnapshotsStore((s) => s.setSnapshots);

  // Shares the ["experiments"] cache key with useExperiments(), so this reads
  // from cache (no extra fetch) in the normal flow.
  const {
    data: experimentsData,
    isLoading: isExperimentsLoading,
    error: experimentsError,
  } = useQuery(
    lists.experiments.listExperiments.queryOptions({
      input: { scope: "related" },
      enabled: !!experimentId,
    }),
  );

  const selected = listItems(experimentsData).find((e) => e.id === experimentId);
  const workbookId = selected?.workbookId ?? undefined;
  const workbookVersionId = selected?.workbookVersionId ?? undefined;
  const hasWorkbook = !!workbookId && !!workbookVersionId;

  const {
    data: versionData,
    isLoading: isVersionLoading,
    error: versionError,
  } = useWorkbookVersionQuery(workbookId, workbookVersionId);

  // Derive the graph in document order (preserve branches; don't collapse to a
  // single path) and hydrate each node so scan + upload read offline off it.
  useEffect(() => {
    const body = versionData;
    const cells = body?.cells;
    if (!cells) return;
    const { nodes, edges } = cellsToFlowGraph(cells);
    setFlowGraph(
      hydrateFlowNodes(nodes, cells, body?.entitySnapshots),
      edges,
      cells,
      workbookVersionId,
      workbookId,
    );
    // Persisted once here so a cold-start resume can re-attach the code offline
    // without the workbook-version query cache.
    if (workbookVersionId) setSnapshots(workbookVersionId, body?.entitySnapshots);
  }, [versionData, workbookVersionId, workbookId, setFlowGraph, setSnapshots]);

  // The list resolved but the experiment has no workbook: every experiment is
  // workbook-backed, so surface an error rather than hang.
  const noWorkbook = !!experimentId && experimentsData != null && !hasWorkbook;

  const isReady = !!versionData?.cells;

  // Clear a previously-loaded graph when this load fails, so consumers don't keep
  // rendering the prior experiment's nodes.
  useEffect(() => {
    if (!isReady && (noWorkbook || versionError)) setFlowNodes([]);
  }, [isReady, noWorkbook, versionError, setFlowNodes]);

  const isLoading =
    !noWorkbook &&
    (isExperimentsLoading ||
      isVersionLoading ||
      (!!experimentId && experimentsData == null && !experimentsError));
  const error =
    experimentsError ??
    versionError ??
    (noWorkbook ? new Error(`Experiment ${experimentId} has no workbook version`) : undefined);

  return { isLoading, error, isReady };
}
