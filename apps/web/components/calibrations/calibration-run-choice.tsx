"use client";

import { CalibrationWizardActions } from "@/components/iot-devices/calibration/wizard/calibration-wizard-actions";
import { PanelCard } from "@/components/iot-devices/monitoring/panel-card";
import { useState } from "react";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { Label } from "@repo/ui/components/label";
import { RadioGroup, RadioGroupItem } from "@repo/ui/components/radio-group";

export type CalibrationRunTarget = "draft" | "released";

interface CalibrationRunChoiceProps {
  draftVersion: number;
  releasedVersion: number;
  onChoose: (target: CalibrationRunTarget) => void;
  onCancel: () => void;
}

interface Option {
  target: CalibrationRunTarget;
  title: string;
  hint: string;
}

/** A draft's runs are test runs, so a lab preparing units while someone edits still needs the released one. */
export function CalibrationRunChoice({
  draftVersion,
  releasedVersion,
  onChoose,
  onCancel,
}: CalibrationRunChoiceProps) {
  const { t } = useTranslation("iot");
  const [selected, setSelected] = useState<CalibrationRunTarget | null>(null);

  const options: Option[] = [
    {
      target: "draft",
      title: t("iot.calibration.trial.draftOption", { version: draftVersion }),
      hint: t("iot.calibration.trial.draftOptionHint"),
    },
    {
      target: "released",
      title: t("iot.calibration.trial.releasedOption"),
      hint: t("iot.calibration.trial.releasedOptionHint", { version: releasedVersion }),
    },
  ];

  function handleChange(value: string) {
    setSelected(value === "draft" ? "draft" : "released");
  }

  function handleContinue() {
    if (selected !== null) {
      onChoose(selected);
    }
  }

  function renderOption(option: Option) {
    const inputId = `calibration-run-${option.target}`;
    return (
      <div
        key={option.target}
        className="hover:bg-muted/40 flex items-start gap-3 rounded-lg border px-4 py-3 transition-colors"
      >
        <RadioGroupItem value={option.target} id={inputId} className="mt-0.5" />
        <Label
          htmlFor={inputId}
          className="min-w-0 flex-1 cursor-pointer flex-col items-start gap-1 font-normal"
        >
          <span className="text-sm font-medium">{option.title}</span>
          <span className="text-muted-foreground text-xs leading-relaxed">{option.hint}</span>
        </Label>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PanelCard
        title={t("iot.calibration.trial.chooseTitle")}
        description={t("iot.calibration.trial.chooseHint", { version: draftVersion })}
      >
        <RadioGroup value={selected ?? ""} onValueChange={handleChange} className="space-y-2">
          {options.map(renderOption)}
        </RadioGroup>
      </PanelCard>
      <CalibrationWizardActions
        secondary={
          <Button type="button" variant="outline" onClick={onCancel}>
            {t("iot.calibration.cta.cancel")}
          </Button>
        }
        primary={
          <Button type="button" onClick={handleContinue} disabled={selected === null}>
            {t("iot.calibration.cta.next")}
          </Button>
        }
      />
    </div>
  );
}
