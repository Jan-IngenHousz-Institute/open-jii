"use client";

import { MousePointer2 } from "lucide-react";
import { useFormContext, useWatch } from "react-hook-form";

import { MAX_DASHBOARD_FILTERS } from "@repo/api/domains/experiment/data/experiment-data.schema";
import { useTranslation } from "@repo/i18n";
import { Separator } from "@repo/ui/components/separator";
import { TooltipProvider } from "@repo/ui/components/tooltip";

import type { DashboardFormValues } from "../dashboard-form-shell";
import type { PlacementTool } from "../widgets/widget-meta";
import { widgetMetaForTool } from "../widgets/widget-meta";
import type { DashboardTool } from "./context/dashboard-editor-context";
import { useDashboardEditor } from "./context/dashboard-editor-context";
import { ToolButton } from "./tool-button";
import { ToolbarShell } from "./toolbar-shell";

const PLACEMENT_TOOLS: PlacementTool[] = ["chart", "text", "table", "filter"];

interface DashboardModebarProps {
  visible: boolean;
}

// Placement modebar shown when no widget is selected: cursor + four
// widget-type placement tools, in a floating pill.
export function DashboardModebar({ visible }: DashboardModebarProps) {
  const { t } = useTranslation("experimentDashboards");
  const { tool, setTool } = useDashboardEditor();
  const { control } = useFormContext<DashboardFormValues>();
  const widgets = useWatch({ control, name: "widgets" });
  const filterCount = widgets.filter((widget) => widget.type === "filter").length;
  const isFilterShareFull = filterCount >= MAX_DASHBOARD_FILTERS;
  const pickTool = (next: DashboardTool) => {
    setTool(tool === next ? "cursor" : next);
  };
  const handleCursor = () => setTool("cursor");

  return (
    <TooltipProvider delayDuration={200}>
      <ToolbarShell visible={visible}>
        <ToolButton
          icon={MousePointer2}
          label={t("editor.modebar.cursor")}
          active={tool === "cursor"}
          onClick={handleCursor}
        />
        <Separator orientation="vertical" className="mx-0.5 h-5" />
        {PLACEMENT_TOOLS.map((placementTool) => (
          <PlacementToolButton
            key={placementTool}
            placementTool={placementTool}
            active={tool === placementTool}
            isFull={placementTool === "filter" && isFilterShareFull}
            onPick={pickTool}
          />
        ))}
      </ToolbarShell>
    </TooltipProvider>
  );
}

interface PlacementToolButtonProps {
  placementTool: PlacementTool;
  active: boolean;
  /** The dashboard holds as many of these as a read leaves room for. */
  isFull: boolean;
  onPick: (tool: PlacementTool) => void;
}

function PlacementToolButton({ placementTool, active, isFull, onPick }: PlacementToolButtonProps) {
  const { t } = useTranslation("experimentDashboards");
  const meta = widgetMetaForTool(placementTool);
  const handleClick = () => onPick(placementTool);
  const label = isFull
    ? t("editor.modebar.filterLimit", { max: MAX_DASHBOARD_FILTERS })
    : t(meta.labelKey);
  return (
    <ToolButton
      icon={meta.icon}
      label={label}
      active={active}
      disabled={isFull}
      onClick={handleClick}
    />
  );
}
