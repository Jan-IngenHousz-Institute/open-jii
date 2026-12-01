"use client";

import { Plus, X } from "lucide-react";
import { useId, useState } from "react";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { Input } from "@repo/ui/components/input";

interface HeatmapCutPointsProps {
  cuts: number[];
  onChange: (cuts: number[]) => void;
}

export function HeatmapCutPoints({ cuts, onChange }: HeatmapCutPointsProps) {
  const { t } = useTranslation("experimentVisualizations");
  const [adding, setAdding] = useState(false);

  return (
    <fieldset className="space-y-2">
      <legend className="text-xs font-medium">{t("workspace.style.heatmapCutPoints")}</legend>
      {cuts.map((cut, index) => (
        <div key={cut} className="flex items-start gap-1">
          <CutPointInput
            label={t("workspace.style.heatmapCutPoint", { number: index + 1 })}
            value={cut}
            usedCuts={cuts}
            onCommit={(value) =>
              onChange(cuts.map((current) => (current === cut ? value : current)))
            }
          />
          {cuts.length > 1 && (
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label={t("workspace.style.heatmapRemoveCutPoint", { number: index + 1 })}
              onClick={() => onChange(cuts.filter((current) => current !== cut))}
            >
              <X />
            </Button>
          )}
        </div>
      ))}
      {adding ? (
        <div className="flex items-start gap-1">
          <CutPointInput
            label={t("workspace.style.heatmapCutPoint", { number: cuts.length + 1 })}
            usedCuts={cuts}
            onCommit={(value) => {
              onChange([...cuts, value]);
              setAdding(false);
            }}
            onCancel={() => setAdding(false)}
          />
        </div>
      ) : (
        <Button type="button" size="sm" variant="outline" onClick={() => setAdding(true)}>
          <Plus />
          {t("workspace.style.heatmapAddCutPoint")}
        </Button>
      )}
    </fieldset>
  );
}

interface CutPointInputProps {
  label: string;
  value?: number;
  usedCuts: number[];
  onCommit: (value: number) => void;
  onCancel?: () => void;
}

function CutPointInput({ label, value, usedCuts, onCommit, onCancel }: CutPointInputProps) {
  const { t } = useTranslation("experimentVisualizations");
  const [draft, setDraft] = useState(value === undefined ? "" : String(value));
  const [error, setError] = useState<string>();
  const errorId = useId();

  const commit = (input: HTMLInputElement) => {
    const number = input.valueAsNumber;
    if (!Number.isFinite(number)) {
      if (value === undefined && input.value === "" && !input.validity.badInput) {
        onCancel?.();
        return;
      }
      setError(t("workspace.style.heatmapCutPointNumber"));
    } else if (number !== value && usedCuts.includes(number)) {
      setError(t("workspace.style.heatmapCutPointDuplicate"));
    } else {
      setDraft(String(number));
      setError(undefined);
      if (number !== value) onCommit(number);
    }
  };

  return (
    <div className="min-w-0 flex-1">
      <Input
        ref={onCancel ? focusNewCutPoint : undefined}
        type="number"
        step="any"
        aria-label={label}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? errorId : undefined}
        value={draft}
        onChange={(event) => {
          setDraft(event.currentTarget.value);
          setError(undefined);
        }}
        onBlur={(event) => commit(event.currentTarget)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            event.currentTarget.blur();
          } else if (event.key === "Escape") {
            event.stopPropagation();
            if (onCancel) {
              onCancel();
            } else {
              setDraft(String(value));
              setError(undefined);
            }
          }
        }}
      />
      {error && (
        <p id={errorId} role="alert" className="text-destructive mt-1 text-xs">
          {error}
        </p>
      )}
    </div>
  );
}

function focusNewCutPoint(input: HTMLInputElement | null) {
  input?.focus();
}
