"use client";

import { Trash2 } from "lucide-react";
import { useId } from "react";
import type { UseFormReturn } from "react-hook-form";
import { useWatch } from "react-hook-form";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { referenceLineColor } from "@repo/ui/components/charts/utils";
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from "@repo/ui/components/form";
import { FormColorInput } from "@repo/ui/components/form-color-input";
import { Input } from "@repo/ui/components/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";

import type { ChartFormValues } from "../../charts/chart-config";

export interface ReferenceLineRowProps {
  form: UseFormReturn<ChartFormValues>;
  index: number;
  supportsSloped?: boolean;
  slopedDisabled?: boolean;
  onRemove: () => void;
}

export function ReferenceLineRow({
  form,
  index,
  supportsSloped = false,
  slopedDisabled = false,
  onRemove,
}: ReferenceLineRowProps) {
  const { t } = useTranslation("experimentVisualizations");
  const labelId = useId();
  const rowPath = `config.referenceLines.${index}` as const;
  const line = useWatch({ control: form.control, name: rowPath });
  const axis = line?.axis;
  const isSloped = line?.axis === "sloped";

  const handleAxisChange = (next: string) => {
    const line = form.getValues(rowPath);
    if (!line || line.axis === next) return;
    const { color, dash, label, width } = line;
    const style = { color, dash, label, width };
    if (next === "sloped" && supportsSloped && !slopedDisabled) {
      form.setValue(
        rowPath,
        { ...style, axis: next, slope: 1, intercept: 0 },
        { shouldDirty: true },
      );
    } else if (next === "x" || next === "y") {
      form.setValue(
        rowPath,
        { ...style, axis: next, value: line.axis === "sloped" ? 0 : line.value },
        { shouldDirty: true },
      );
    }
  };

  const numericField = (
    key: "value" | "slope" | "intercept",
    label: string,
    current: number | undefined,
  ) => (
    <FormField
      control={form.control}
      name={`${rowPath}.${key}`}
      render={({ field }) => (
        <FormItem className="min-w-0 flex-1">
          <FormLabel className="text-xs font-medium">{label}</FormLabel>
          <FormControl>
            <Input
              type="number"
              step="any"
              value={Number.isFinite(current) ? current : ""}
              onChange={(event) => {
                const value = event.currentTarget.valueAsNumber;
                field.onChange(Number.isFinite(value) ? value : undefined);
              }}
            />
          </FormControl>
          {key !== "value" && <FormMessage className="text-xs" />}
        </FormItem>
      )}
    />
  );

  return (
    <div className="space-y-2 rounded-md border p-3">
      <div className="flex items-end gap-2">
        <FormField
          control={form.control}
          name={`${rowPath}.axis`}
          render={() => (
            <FormItem className={supportsSloped ? "w-28 shrink-0" : "w-20 shrink-0"}>
              <FormLabel className="text-xs font-medium">
                {t("workspace.style.referenceLineAxis")}
              </FormLabel>
              <Select value={axis} onValueChange={handleAxisChange}>
                <FormControl>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                </FormControl>
                <SelectContent>
                  <SelectItem value="x">X</SelectItem>
                  <SelectItem value="y">Y</SelectItem>
                  {(supportsSloped || isSloped) && (
                    <SelectItem value="sloped" disabled={slopedDisabled || !supportsSloped}>
                      {t("workspace.style.referenceLineSloped")}
                    </SelectItem>
                  )}
                </SelectContent>
              </Select>
            </FormItem>
          )}
        />

        {!isSloped && numericField("value", t("workspace.style.referenceLineValue"), line?.value)}

        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="ml-auto h-9 w-9 shrink-0"
          onClick={onRemove}
          aria-label={t("workspace.style.referenceLineRemove")}
        >
          <Trash2 className="text-muted-foreground h-4 w-4" />
        </Button>
      </div>

      {isSloped && (
        <div className="flex gap-2">
          {numericField("slope", t("workspace.style.referenceLineSlope"), line.slope)}
          {numericField("intercept", t("workspace.style.referenceLineIntercept"), line.intercept)}
        </div>
      )}

      <div className="flex items-end gap-2">
        <FormField
          control={form.control}
          name={`config.referenceLines.${index}.color` as never}
          render={({ field }) => (
            <FormItem className="shrink-0">
              <FormLabel className="text-xs font-medium">
                {t("workspace.style.referenceLineColor")}
              </FormLabel>
              <FormControl>
                <FormColorInput
                  value={typeof field.value === "string" ? field.value : undefined}
                  fallback={referenceLineColor()}
                  onCommit={field.onChange}
                  showHex={false}
                />
              </FormControl>
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name={`config.referenceLines.${index}.dash` as never}
          render={({ field }) => (
            <FormItem className="w-28 shrink-0">
              <FormLabel className="text-xs font-medium">
                {t("workspace.style.referenceLineDash")}
              </FormLabel>
              <Select value={String(field.value)} onValueChange={field.onChange}>
                <FormControl>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                </FormControl>
                <SelectContent>
                  <SelectItem value="solid">
                    {t("workspace.style.referenceLineDashes.solid")}
                  </SelectItem>
                  <SelectItem value="dash">
                    {t("workspace.style.referenceLineDashes.dash")}
                  </SelectItem>
                  <SelectItem value="dot">
                    {t("workspace.style.referenceLineDashes.dot")}
                  </SelectItem>
                  <SelectItem value="dashdot">
                    {t("workspace.style.referenceLineDashes.dashdot")}
                  </SelectItem>
                </SelectContent>
              </Select>
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name={`config.referenceLines.${index}.label` as never}
          render={({ field }) => (
            <FormItem className="flex-1">
              <FormLabel htmlFor={labelId} className="text-xs font-medium">
                {t("workspace.style.referenceLineLabel")}
              </FormLabel>
              <FormControl>
                <Input
                  id={labelId}
                  type="text"
                  value={typeof field.value === "string" ? field.value : ""}
                  onChange={field.onChange}
                  placeholder={t("workspace.style.referenceLineLabelPlaceholder")}
                />
              </FormControl>
            </FormItem>
          )}
        />
      </div>
    </div>
  );
}
