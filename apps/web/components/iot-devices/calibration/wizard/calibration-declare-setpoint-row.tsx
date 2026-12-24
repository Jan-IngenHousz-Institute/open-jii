"use client";

import { useFormContext } from "react-hook-form";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from "@repo/ui/components/form";
import { Input } from "@repo/ui/components/input";

import type { DeclareInstrumentFormValues } from "./declare-instrument-form";

interface CalibrationDeclareSetpointRowProps {
  index: number;
  disabled: boolean;
  onRemove: (index: number) => void;
}

type NumberField = "min" | "max" | "decimals";

/** One value the bench may set: its command and the limits the class holds every value to. */
export function CalibrationDeclareSetpointRow({
  index,
  disabled,
  onRemove,
}: CalibrationDeclareSetpointRowProps) {
  const { t } = useTranslation("iot");
  const form = useFormContext<DeclareInstrumentFormValues>();

  function renderText(name: "name" | "unit" | "command", isMono: boolean) {
    return (
      <FormField
        control={form.control}
        name={`setpoints.${index}.${name}`}
        disabled={disabled}
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t(`iot.calibration.declare.setpoint.${name}`)}</FormLabel>
            <FormControl>
              <Input className={isMono ? "font-mono" : undefined} {...field} />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
    );
  }

  function renderNumber(name: NumberField) {
    return (
      <FormField
        control={form.control}
        name={`setpoints.${index}.${name}`}
        disabled={disabled}
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t(`iot.calibration.declare.setpoint.${name}`)}</FormLabel>
            <FormControl>
              <Input
                type="number"
                step="any"
                {...field}
                onChange={(event) => field.onChange(event.target.valueAsNumber)}
              />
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
      <p className="text-muted-foreground text-xs">
        {t("iot.calibration.declare.setpoint.commandHint")}
      </p>
      <div className="grid grid-cols-3 gap-3">
        {renderNumber("min")}
        {renderNumber("max")}
        {renderNumber("decimals")}
      </div>
      <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={handleRemove}>
        {t("iot.calibration.declare.remove")}
      </Button>
    </li>
  );
}
