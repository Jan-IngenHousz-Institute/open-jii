"use client";

import { Filter } from "lucide-react";
import { useId } from "react";
import { useFormContext } from "react-hook-form";

import type { ExperimentFilterWidget } from "@repo/api/domains/experiment/dashboards/experiment-dashboards.schema";
import type { ExperimentDataFilterValue } from "@repo/api/domains/experiment/data/experiment-data.schema";
import { useTranslation } from "@repo/i18n";

import { operatorValueShape } from "../../../data-filters/filter-operators";
import { FilterValueInput } from "../../../data-filters/value-input";
import { useDashboardFilterWidget } from "../../dashboard-filters-context";
import type { DashboardFormValues } from "../../dashboard-form-shell";
import { FilterIssueMessage } from "./filter-issue-message";
import { useFilterWidgetConfig } from "./use-filter-widget-config";

interface FilterWidgetEditorProps {
  widget: ExperimentFilterWidget;
  experimentId: string;
  widgetIndex: number;
}

export function FilterWidgetEditor({ widget, experimentId, widgetIndex }: FilterWidgetEditorProps) {
  const { t } = useTranslation("experimentDashboards");
  const form = useFormContext<DashboardFormValues>();
  const { tableName, operator, column, operatorLabel, displayTitle } = useFilterWidgetConfig(
    widget,
    experimentId,
  );
  const { issue } = useDashboardFilterWidget(widget.id);
  const issueId = useId();

  const handleChange = (next: ExperimentDataFilterValue) => {
    const isEmptyList =
      operator &&
      operatorValueShape(operator) === "array" &&
      Array.isArray(next) &&
      next.length === 0;
    form.setValue(
      `widgets.${widgetIndex}.config`,
      { ...widget.config, defaultValue: isEmptyList ? undefined : next },
      { shouldDirty: true },
    );
  };

  if (!tableName || !operator || !displayTitle) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center text-muted-foreground">
        <div className="flex size-10 items-center justify-center rounded-full bg-muted/40">
          <Filter className="size-5" />
        </div>
        <div className="text-sm font-medium text-foreground">
          {t("editor.filterConfig.configureLabel")}
        </div>
        <p className="text-xs">{t("editor.filterConfig.configureHint")}</p>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col gap-2 p-3">
      <div className="flex min-w-0 items-baseline gap-1.5">
        <span className="truncate text-sm font-medium">{displayTitle}</span>
        <span className="shrink-0 text-xs text-muted-foreground">{operatorLabel}</span>
      </div>
      <FilterValueInput
        column={column}
        operator={operator}
        value={widget.config.defaultValue ?? ""}
        onChange={handleChange}
        experimentId={experimentId}
        tableName={tableName}
        errorMessageId={issue ? issueId : undefined}
      />
      {issue && <FilterIssueMessage id={issueId} issue={issue} />}
      <p className="text-[10px] text-muted-foreground/80">
        {t("editor.filterConfig.defaultValueHint")}
      </p>
    </div>
  );
}
