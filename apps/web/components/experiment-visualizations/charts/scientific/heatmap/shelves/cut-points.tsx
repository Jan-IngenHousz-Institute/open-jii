"use client";

import { Plus, X } from "lucide-react";
import { useCallback, useId, useRef, useState } from "react";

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
        <CutPointInput
          key={cut}
          label={t("workspace.style.heatmapCutPoint", { number: index + 1 })}
          value={cut}
          usedCuts={cuts}
          onCommit={(value) => onChange(cuts.map((current) => (current === cut ? value : current)))}
          remove={
            cuts.length > 1
              ? {
                  label: t("workspace.style.heatmapRemoveCutPoint", { number: index + 1 }),
                  onClick: () => onChange(cuts.filter((current) => current !== cut)),
                }
              : undefined
          }
        />
      ))}
      {adding ? (
        <CutPointInput
          label={t("workspace.style.heatmapCutPoint", { number: cuts.length + 1 })}
          usedCuts={cuts}
          onCommit={(value) => {
            onChange([...cuts, value]);
            setAdding(false);
          }}
          onCancel={() => setAdding(false)}
        />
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
  remove?: { label: string; onClick: () => void };
}

function CutPointInput({ label, value, usedCuts, onCommit, onCancel, remove }: CutPointInputProps) {
  const { t } = useTranslation("experimentVisualizations");
  const [draft, setDraft] = useState(value === undefined ? "" : String(value));
  const [error, setError] = useState<string>();
  const errorId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const isNew = value === undefined;
  const attachInput = useCallback(
    (input: HTMLInputElement | null) => {
      inputRef.current = input;
      if (isNew) input?.focus();
    },
    [isNew],
  );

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
    <div
      className="flex items-start gap-1"
      onBlur={(event) => {
        // Keep the draft until focus leaves the row so Remove can discard it.
        if (inputRef.current && !event.currentTarget.contains(event.relatedTarget)) {
          commit(inputRef.current);
        }
      }}
    >
      <div className="min-w-0 flex-1">
        <Input
          ref={attachInput}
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
      {remove && (
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label={remove.label}
          onPointerDown={(event) => {
            if (inputRef.current === event.currentTarget.ownerDocument.activeElement) {
              event.preventDefault();
            }
          }}
          onClick={remove.onClick}
        >
          <X />
        </Button>
      )}
    </div>
  );
}
