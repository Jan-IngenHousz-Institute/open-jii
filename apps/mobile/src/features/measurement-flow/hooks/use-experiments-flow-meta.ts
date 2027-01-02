import { useQueries } from "@tanstack/react-query";
import { estimateFlowDuration } from "~/features/measurement-flow/utils/estimate-flow-duration";
import { hydrateFlowNodes } from "~/features/measurement-flow/utils/hydrate-flow-nodes";
import { orderFlowNodes } from "~/features/measurement-flow/utils/order-flow-nodes";
import { orpc } from "~/shared/api/orpc";
import type { FlowNode } from "~/shared/measurements/flow-node";
import { countFlowSteps, isQuestionsOnlyFlow } from "~/shared/measurements/flow-node";

import type { ExperimentListItem } from "@repo/api/domains/experiment/experiment.schema";
import type { WorkbookVersion } from "@repo/api/domains/workbook/workbook-version.schema";
import { cellsToFlowGraph } from "@repo/api/transforms/cells-to-flow";

export interface ExperimentFlowMeta {
  requiresDevice: boolean;
  questionsOnly: boolean;
  stepCount: number;
  durationMin: number;
}

/**
 * Whether the exact workbook version an experiment pins is on this phone.
 * An earlier version does not count: the experiment would not start with it.
 */
export type OfflineState = "ready" | "missing" | "unknown";

function metadata(nodes: FlowNode[]): ExperimentFlowMeta {
  return {
    requiresDevice: nodes.some((n) => n.type === "measurement"),
    questionsOnly: isQuestionsOnlyFlow(nodes),
    stepCount: countFlowSteps(nodes),
    durationMin: estimateFlowDuration(nodes),
  };
}

function versionMeta({ cells, entitySnapshots }: WorkbookVersion) {
  const { nodes, edges } = cellsToFlowGraph(cells);
  return metadata(hydrateFlowNodes(orderFlowNodes(nodes, edges), cells, entitySnapshots));
}

type ExperimentRef = Pick<ExperimentListItem, "id" | "workbookId" | "workbookVersionId">;

export function useExperimentsFlowMeta(experiments: ExperimentRef[]): {
  meta: Record<string, ExperimentFlowMeta>;
  offline: Record<string, OfflineState>;
} {
  // Published versions are immutable and already prefetched for offline use.
  // Several experiments can share the same pin.
  const pins = new Map<string, string>();
  for (const { workbookId, workbookVersionId } of experiments) {
    if (workbookId && workbookVersionId) pins.set(workbookVersionId, workbookId);
  }
  const versions = useQueries({
    queries: Array.from(pins, ([versionId, id]) =>
      orpc.workbooks.getWorkbookVersion.queryOptions({
        input: { id, versionId },
        staleTime: Infinity,
        meta: { suppressToast: true },
        select: versionMeta,
      }),
    ),
  });
  const byVersion = new Map(Array.from(pins.keys(), (id, i) => [id, versions[i]]));
  const out: Record<string, ExperimentFlowMeta> = {};
  const offline: Record<string, OfflineState> = {};
  const fallback = experiments.filter(({ id, workbookVersionId }) => {
    const version = workbookVersionId && byVersion.get(workbookVersionId);
    if (!version) return true;
    if (version.data) out[id] = version.data;
    const isMissing = !version.data && (version.isError || version.isPaused);
    offline[id] = version.data ? "ready" : isMissing ? "missing" : "unknown";
    return isMissing;
  });

  // Preserve the graph-only heuristic when no pinned version is available.
  const flows = useQueries({
    queries: fallback.map(({ id }) =>
      orpc.experiments.getFlow.queryOptions({
        input: { id },
        enabled: !!id,
        meta: { suppressToast: true },
      }),
    ),
  });
  flows.forEach(({ data }, i) => {
    if (data?.graph)
      out[fallback[i].id] = metadata(orderFlowNodes(data.graph.nodes, data.graph.edges));
  });
  return { meta: out, offline };
}
