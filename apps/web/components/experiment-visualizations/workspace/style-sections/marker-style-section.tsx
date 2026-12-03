"use client";

import type { UseFormReturn } from "react-hook-form";
import { useWatch } from "react-hook-form";

import { useTranslation } from "@repo/i18n";
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@repo/ui/components/form";
import { FormSlider } from "@repo/ui/components/form-slider";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";
import { Switch } from "@repo/ui/components/switch";

import { MARKER_SYMBOLS } from "../../charts/cartesian/marker-symbols";
import type { ChartFormValues } from "../../charts/chart-config";
import { CollapsibleStyleSection } from "./shared/collapsible-style-section";

interface MarkerStyleSectionProps {
  form: UseFormReturn<ChartFormValues>;
  titleKey?: string;
  defaultTitle?: string;
  flat?: boolean;
  canUseGroupShapes?: boolean;
}

/**
 * Reusable marker-style controls: size + symbol. `marker.opacity` is
 * not here; it's exposed via each chart's primary section.
 */
export function MarkerStyleSection({
  form,
  titleKey = "workspace.style.markerOptions",
  defaultTitle,
  flat = false,
  canUseGroupShapes,
}: MarkerStyleSectionProps) {
  const { t } = useTranslation("experimentVisualizations");
  const groupShapes = useWatch({ control: form.control, name: "config.markerShapePerGroup" });
  const groupShapesActive = canUseGroupShapes === true && groupShapes === true;

  return (
    <CollapsibleStyleSection title={t(titleKey, defaultTitle ?? "Markers")} flat={flat}>
      <FormField
        control={form.control}
        name="config.marker.size"
        render={({ field }) => (
          <FormSlider
            label={t("workspace.style.markerSize")}
            // Plotly types marker.size as `number | number[]` for per-point
            // sizing; the slider only edits the scalar form. Fall back when
            // an array (e.g. bubble's per-point sizes) is present.
            value={typeof field.value === "number" ? field.value : undefined}
            fallback={6}
            min={1}
            max={20}
            step={1}
            onCommit={field.onChange}
            formatBadge={(v) => `${v}px`}
          />
        )}
      />

      <FormField
        control={form.control}
        name="config.marker.symbol"
        render={({ field }) => (
          <FormItem>
            <FormLabel className="text-xs font-medium">
              {t("workspace.style.markerShape")}
            </FormLabel>
            <Select
              value={String(field.value ?? "circle")}
              onValueChange={field.onChange}
              disabled={groupShapesActive}
            >
              <FormControl>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
              </FormControl>
              <SelectContent>
                {MARKER_SYMBOLS.map(({ value, label }) => (
                  <SelectItem key={value} value={value}>
                    {t(`workspace.markerSymbols.${label}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FormMessage />
          </FormItem>
        )}
      />

      {canUseGroupShapes !== undefined && (
        <FormField
          control={form.control}
          name="config.markerShapePerGroup"
          render={({ field }) => (
            <FormItem>
              <div className="flex items-center justify-between gap-2">
                <FormLabel className="text-xs font-medium">
                  {t("workspace.style.markerShapePerGroup")}
                </FormLabel>
                <FormControl>
                  <Switch
                    checked={groupShapesActive}
                    disabled={!canUseGroupShapes}
                    onCheckedChange={field.onChange}
                  />
                </FormControl>
              </div>
              {!canUseGroupShapes && (
                <FormDescription className="text-xs">
                  {t("workspace.style.markerShapePerGroupNeedsCategorical")}
                </FormDescription>
              )}
            </FormItem>
          )}
        />
      )}
    </CollapsibleStyleSection>
  );
}
