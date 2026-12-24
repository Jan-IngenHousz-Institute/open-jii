"use client";

import { useFormContext } from "react-hook-form";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from "@repo/ui/components/form";
import { Input } from "@repo/ui/components/input";

import type { DeclareInstrumentFormValues } from "./declare-instrument-form";

interface CalibrationDeclareReadingRowProps {
  index: number;
  disabled: boolean;
  onRemove: (index: number) => void;
}

type ReadingField = "name" | "unit" | "command" | "pattern";

/** One number the bench may read: its command and the pattern that picks the number out. */
export function CalibrationDeclareReadingRow({
  index,
  disabled,
  onRemove,
}: CalibrationDeclareReadingRowProps) {
  const { t } = useTranslation("iot");
  const form = useFormContext<DeclareInstrumentFormValues>();

  function renderText(name: ReadingField, isMono: boolean) {
    return (
      <FormField
        control={form.control}
        name={`readings.${index}.${name}`}
        disabled={disabled}
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t(`iot.calibration.declare.reading.${name}`)}</FormLabel>
            <FormControl>
              <Input className={isMono ? "font-mono" : undefined} {...field} />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
    );
  }

  function handleRemove() {
    onRemove(index);
  }

  return (
    <li className="space-y-3 rounded-md border p-3">
      <div className="grid grid-cols-2 gap-3">
        {renderText("name", true)}
        {renderText("unit", false)}
      </div>
      {renderText("command", true)}
      {renderText("pattern", true)}
      <p className="text-muted-foreground text-xs">
        {t("iot.calibration.declare.reading.patternHint")}
      </p>
      <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={handleRemove}>
        {t("iot.calibration.declare.remove")}
      </Button>
    </li>
  );
}
