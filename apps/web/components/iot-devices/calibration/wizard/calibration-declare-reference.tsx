"use client";

import { useTranslation } from "@repo/i18n";
import { FormControl, FormLabel, useFormField } from "@repo/ui/components/form";
import { Label } from "@repo/ui/components/label";
import { RadioGroup, RadioGroupItem } from "@repo/ui/components/radio-group";

type InstrumentUse = "reference" | "driven";

const INSTRUMENT_USES: InstrumentUse[] = ["reference", "driven"];

interface CalibrationDeclareReferenceProps {
  isReference: boolean | undefined;
  disabled: boolean;
  onChange: (isReference: boolean) => void;
}

/** Asked, never preselected: a supply also reads, so nothing else in the form tells the two apart. */
export function CalibrationDeclareReference({
  isReference,
  disabled,
  onChange,
}: CalibrationDeclareReferenceProps) {
  const { t } = useTranslation("iot");
  const { error, formMessageId } = useFormField();

  const label = t("iot.calibration.declare.use.label");
  const isUnanswered = isReference === undefined;
  const chosen = INSTRUMENT_USES.find((use) => (use === "reference") === isReference);

  function handleChange(use: string) {
    onChange(use === "reference");
  }

  function renderUse(use: InstrumentUse) {
    const inputId = `declare-instrument-use-${use}`;
    return (
      <div
        key={use}
        className="hover:bg-muted/40 flex items-start gap-3 rounded-lg border px-4 py-3 transition-colors"
      >
        <RadioGroupItem value={use} id={inputId} className="mt-0.5" />
        <Label
          htmlFor={inputId}
          className="min-w-0 flex-1 cursor-pointer flex-col items-start gap-1 font-normal"
        >
          <span className="text-sm font-medium">{t(`iot.calibration.declare.use.${use}`)}</span>
          <span className="text-muted-foreground text-xs leading-relaxed">
            {t(`iot.calibration.declare.use.${use}Hint`)}
          </span>
        </Label>
      </div>
    );
  }

  return (
    <>
      <FormLabel>{label}</FormLabel>
      <FormControl>
        <RadioGroup
          aria-label={label}
          value={chosen ?? ""}
          onValueChange={handleChange}
          disabled={disabled}
          className="space-y-2"
        >
          {INSTRUMENT_USES.map(renderUse)}
        </RadioGroup>
      </FormControl>
      {error && (
        <p id={formMessageId} className="text-destructive text-sm">
          {isUnanswered
            ? t("iot.calibration.declare.use.missing")
            : t("iot.calibration.declare.use.needsReading")}
        </p>
      )}
    </>
  );
}
