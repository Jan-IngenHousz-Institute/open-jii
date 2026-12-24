import { isExperimentReadDenied } from "@/hooks/experiment/useExperimentAccess/experiment-access-query";
import { useExperimentAccess } from "@/hooks/experiment/useExperimentAccess/useExperimentAccess";
import * as React from "react";

import type { AssistantChartPart } from "@repo/api/domains/assistant/assistant.schema";
import { useTranslation } from "@repo/i18n";
import { Spinner } from "@repo/ui/components/spinner";
import { useInView } from "@repo/ui/hooks/use-in-view";

import { AssistantBoundary } from "../assistant-boundary";

// The chart types and Plotly load with the first chart that comes into view.
const ChartCard = React.lazy(() =>
  import("./chart-card").then((module) => ({ default: module.ChartCard })),
);

interface ChartPartProps {
  part: AssistantChartPart;
  turnId: string;
}

/** A chart in an answer. It reads its data again each time, so it needs access today. */
export function ChartPart({ part, turnId }: ChartPartProps) {
  const { t } = useTranslation("assistant");
  const [ref, isSeen] = useInView<HTMLDivElement>();
  const access = useExperimentAccess(part.experimentId);

  const loading = (
    <div className="grid h-80 place-items-center rounded-lg border">
      <Spinner className="text-muted-foreground size-5" aria-label={t("chart.loading")} />
    </div>
  );
  const isDenied = isExperimentReadDenied(access.error);

  return (
    <div ref={ref}>
      {isDenied || (access.isError && !access.data) ? (
        <ChartNotice>{t(isDenied ? "chart.noAccess" : "chart.failed")}</ChartNotice>
      ) : access.data && isSeen ? (
        <AssistantBoundary fallback={<ChartNotice>{t("chart.failed")}</ChartNotice>}>
          <React.Suspense fallback={loading}>
            <ChartCard part={part} turnId={turnId} access={access.data} />
          </React.Suspense>
        </AssistantBoundary>
      ) : (
        loading
      )}
    </div>
  );
}

const ChartNotice = ({ children }: { children: React.ReactNode }) => (
  <p className="text-muted-foreground rounded-lg border border-dashed p-3 text-sm">{children}</p>
);
