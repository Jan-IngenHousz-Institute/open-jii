"use client";

import { Plus } from "lucide-react";
import type { UseFormReturn } from "react-hook-form";
import { useWatch } from "react-hook-form";

import type { ExperimentDataColumn } from "@repo/api/domains/experiment/data/experiment-data.schema";
import { supportsSlopedReferenceLines } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";

import { effectiveSeriesAxis } from "../../charts/cartesian/series-axis";
import type { ChartFormValues } from "../../charts/chart-config";
import { defaultAxisTypeFor } from "../../charts/chart-config";
import type { ReferenceLine } from "../../charts/chart-options";
import { forcesLinearAxis } from "../../charts/data/aggregation";
import { dataSourcesByRole, firstDataSourceByRole } from "../../charts/data/data-sources";
import { useChartAxisPreview } from "../context/chart-axis-preview-context";
import { ReferenceLineRow } from "./reference-line-row";
import { CollapsibleStyleSection } from "./shared/collapsible-style-section";

interface ReferenceLinesSectionProps {
  form: UseFormReturn<ChartFormValues>;
  flat?: boolean;
  columns?: readonly ExperimentDataColumn[];
}

const DEFAULT_COLOR = "#9ca3af";

export function ReferenceLinesSection({
  form,
  flat = false,
  columns = [],
}: ReferenceLinesSectionProps) {
  const { t } = useTranslation("experimentVisualizations");

  // Watched and set, not `useFieldArray`: that writes `[]` into an absent array on
  // mount, which autosave reads as an edit.
  const [lines, chartType, xType, yType, sources] = useWatch({
    control: form.control,
    name: [
      "config.referenceLines",
      "chartType",
      "config.xAxisType",
      "config.yAxisType",
      "dataConfig.dataSources",
    ],
  });
  const referenceLines = lines ?? [];
  const supportsSloped = supportsSlopedReferenceLines(chartType);
  const displayedAxes = useChartAxisPreview();
  const x = firstDataSourceByRole(sources, "x")?.source.columnName;
  const typeOfColumn = (name: string | undefined) =>
    defaultAxisTypeFor(columns.find((column) => column.name === name)?.type_text);
  const yTypes = dataSourcesByRole(sources, "y")
    .filter(({ source }, index) => effectiveSeriesAxis(source.axis, index, false) === "primary")
    .map(({ source }) =>
      forcesLinearAxis(source.aggregate) ? "linear" : typeOfColumn(source.columnName),
    );
  const inferredNonNumericY =
    yTypes.includes("category") || (yTypes.length > 0 && yTypes.every((type) => type === "date"));
  const needsNumericAxes =
    supportsSloped &&
    (displayedAxes
      ? isNonNumericAxis(displayedAxes.x) || isNonNumericAxis(displayedAxes.y)
      : isNonNumericAxis(xType) ||
        isNonNumericAxis(yType) ||
        (xType !== "log" && isNonNumericAxis(typeOfColumn(x))) ||
        (yType !== "log" && inferredNonNumericY));

  const setReferenceLines = (next: ReferenceLine[]) => {
    form.setValue("config.referenceLines", next, { shouldDirty: true });
  };

  const handleAdd = () => {
    setReferenceLines([
      ...referenceLines,
      { axis: "y", value: 0, label: "", color: DEFAULT_COLOR, dash: "dash" },
    ]);
  };

  const handleRemove = (index: number) => {
    setReferenceLines(referenceLines.filter((_, i) => i !== index));
  };

  return (
    <CollapsibleStyleSection title={t("workspace.style.referenceLines")} flat={flat}>
      {referenceLines.length === 0 && (
        <p className="text-muted-foreground text-xs">{t("workspace.style.referenceLinesEmpty")}</p>
      )}
      {needsNumericAxes && referenceLines.some((line) => line.axis === "sloped") && (
        <p className="text-muted-foreground text-xs">
          {t("workspace.style.referenceLineSlopedRequiresNumericAxes")}
        </p>
      )}

      {referenceLines.map((_, index) => (
        // Rows bind by index, so an index key keeps each row on its own form path.
        <ReferenceLineRow
          key={index}
          form={form}
          index={index}
          supportsSloped={supportsSloped}
          slopedDisabled={needsNumericAxes}
          onRemove={() => handleRemove(index)}
        />
      ))}

      <Button type="button" variant="outline" size="sm" className="w-full" onClick={handleAdd}>
        <Plus className="mr-1 h-3 w-3" />
        {t("workspace.style.referenceLineAdd")}
      </Button>
    </CollapsibleStyleSection>
  );
}

function isNonNumericAxis(type: string | undefined): boolean {
  return type === "date" || type === "category" || type === "multicategory";
}
