"use client";

import { Circle, LayoutGrid, Minus, MoveVertical, Settings2 } from "lucide-react";
import { useWatch } from "react-hook-form";

import { DisplayOptionsSection } from "../../../../workspace/style-sections/display-options-section";
import { ErrorBarStyleSection } from "../../../../workspace/style-sections/error-bar-style-section";
import { FacetStyleSection } from "../../../../workspace/style-sections/facet-style-section";
import { MarkerStyleSection } from "../../../../workspace/style-sections/marker-style-section";
import { ReferenceLinesSection } from "../../../../workspace/style-sections/reference-lines-section";
import { resolveColorMode } from "../../../colors/color-mode";
import { firstDataSourceByRole } from "../../../data/data-sources";
import { hasAnyErrorColumn, hasFacetSource } from "../../../shelf-visibility";
import type { ChartPanelProps, ShelfDef } from "../../../types";

function ScatterDisplay({ form, flat }: ChartPanelProps) {
  return <DisplayOptionsSection form={form} flat={flat} />;
}

function ScatterMarker({ form, columns, flat }: ChartPanelProps) {
  const sources = useWatch({ control: form.control, name: "dataConfig.dataSources" });
  const mode = useWatch({ control: form.control, name: "config.colorMode" });
  const colorColumn = firstDataSourceByRole(sources, "color")?.source.columnName;
  const columnType = columns.find((column) => column.name === colorColumn)?.type_text;
  const canUseGroupShapes =
    Boolean(colorColumn) && resolveColorMode(mode, columnType) === "categorical";

  return (
    <MarkerStyleSection
      form={form}
      titleKey="workspace.style.scatterOptions"
      flat={flat}
      canUseGroupShapes={canUseGroupShapes}
    />
  );
}

function ScatterErrorBar({ form, flat }: ChartPanelProps) {
  return <ErrorBarStyleSection form={form} flat={flat} />;
}

function ScatterReferenceLines({ form, flat }: ChartPanelProps) {
  return <ReferenceLinesSection form={form} flat={flat} />;
}

function ScatterFacetStyle({ form, flat }: ChartPanelProps) {
  return <FacetStyleSection form={form} flat={flat} />;
}

export const scatterStyleShelves: ShelfDef[] = [
  {
    key: "display",
    labelKey: "workspace.style.display",
    icon: Settings2,
    Component: ScatterDisplay,
  },
  {
    key: "marker",
    labelKey: "workspace.style.scatterOptions",
    icon: Circle,
    Component: ScatterMarker,
  },
  {
    key: "errorBar",
    labelKey: "workspace.style.errorBarOptions",
    icon: MoveVertical,
    Component: ScatterErrorBar,
    visible: hasAnyErrorColumn,
  },
  {
    key: "referenceLines",
    labelKey: "workspace.style.referenceLines",
    icon: Minus,
    Component: ScatterReferenceLines,
  },
  {
    key: "facet",
    labelKey: "workspace.style.facetOptions",
    icon: LayoutGrid,
    Component: ScatterFacetStyle,
    visible: hasFacetSource,
  },
];
