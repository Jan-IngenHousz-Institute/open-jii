import type { ReactNode } from "react";

import { useTranslation } from "@repo/i18n";

import { useBlockView } from "../block-layout";
import { ResizeHandle } from "../resize-handle";

// Only measure the graph itself. Warnings, legends outside the graph, and
// timing details can change height independently of a drag.
export function ResizablePlot({
  id,
  height,
  children,
}: {
  id: string;
  height: number;
  children: ReactNode;
}) {
  const view = useBlockView();
  const { t } = useTranslation("workbook");
  const size =
    view === "both"
      ? "max(320px, 100cqh - 168px)"
      : view === "output"
        ? "max(400px, 100dvh - 200px)"
        : `var(--plot-height, ${height}px)`;
  return (
    <div>
      <div style={{ height: size }}>{children}</div>
      {view === "workbook" && (
        <ResizeHandle
          variable="--plot-height"
          storageId={id}
          min={Math.min(360, height)}
          max={1600}
          label={t("layout.chartHeight")}
        />
      )}
    </div>
  );
}
