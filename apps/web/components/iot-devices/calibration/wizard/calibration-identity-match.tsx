"use client";

import { useTranslation } from "@repo/i18n";

interface CalibrationIdentityMatchProps {
  lines: string[];
  identityText: string;
}

/** Marks what the identity text matches in the port's own answer, as Connect will look for it. */
export function CalibrationIdentityMatch({ lines, identityText }: CalibrationIdentityMatchProps) {
  const { t } = useTranslation("iot");

  const wanted = identityText.trim().toUpperCase();
  const line = lines.find((candidate) => candidate.toUpperCase().includes(wanted));
  if (wanted === "" || line === undefined) {
    return null;
  }

  const start = line.toUpperCase().indexOf(wanted);
  const end = start + wanted.length;

  return (
    <div className="space-y-1 text-xs">
      <p className="text-muted-foreground">{t("iot.calibration.declare.identityMatch")}</p>
      <p className="break-all font-mono">
        {line.slice(0, start)}
        <mark className="bg-primary/20 text-foreground rounded-sm">{line.slice(start, end)}</mark>
        {line.slice(end)}
      </p>
    </div>
  );
}
