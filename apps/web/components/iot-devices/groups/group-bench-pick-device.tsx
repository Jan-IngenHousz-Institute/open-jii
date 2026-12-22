"use client";

import { useState } from "react";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { Label } from "@repo/ui/components/label";
import { RadioGroup, RadioGroupItem } from "@repo/ui/components/radio-group";

export interface BenchCandidate {
  id: string;
  label: string;
  serialNumber: string;
}

interface GroupBenchPickDeviceProps {
  unitId: string;
  /** The four bytes the unit reported. */
  reported: string;
  candidates: BenchCandidate[];
  actionLabel: string;
  isPending?: boolean;
  onPick: (deviceId: string) => void;
}

/**
 * Four bytes never pick a device on their own: a sole fit is pre-selected and confirmed, and
 * several are picked from.
 */
export function GroupBenchPickDevice({
  unitId,
  reported,
  candidates,
  actionLabel,
  isPending,
  onPick,
}: GroupBenchPickDeviceProps) {
  const { t } = useTranslation("iot");
  const soleFit = candidates.length === 1 ? candidates.at(0) : undefined;
  const [chosenId, setChosenId] = useState(soleFit?.id ?? "");
  const hasChoice = chosenId !== "";

  function renderCandidate(candidate: BenchCandidate) {
    const inputId = `bench-${unitId}-${candidate.id}`;
    return (
      <div key={candidate.id} className="flex items-start gap-3">
        <RadioGroupItem value={candidate.id} id={inputId} className="mt-0.5" />
        <Label
          htmlFor={inputId}
          className="min-w-0 flex-1 cursor-pointer flex-col items-start gap-0.5 font-normal"
        >
          <span className="text-sm">{candidate.label}</span>
          <span className="text-muted-foreground font-mono text-xs">{candidate.serialNumber}</span>
        </Label>
      </div>
    );
  }

  function confirm() {
    onPick(chosenId);
  }

  return (
    <div className="space-y-2">
      <p className="text-sm">
        {t("iot.groups.bench.unit.fits", { reported, count: candidates.length })}
      </p>
      <RadioGroup value={chosenId} onValueChange={setChosenId} className="space-y-1">
        {candidates.map(renderCandidate)}
      </RadioGroup>
      <Button type="button" size="sm" disabled={!hasChoice || isPending} onClick={confirm}>
        {actionLabel}
      </Button>
    </div>
  );
}
