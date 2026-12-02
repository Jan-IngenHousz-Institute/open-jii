"use client";

import type { ChangeEvent } from "react";
import { useId, useState } from "react";

import type { ExperimentDataFilterValue } from "@repo/api/domains/experiment/data/experiment-data.schema";
import { parseNumericExclusionToken } from "@repo/api/transforms/numeric-filter-token";
import { useTranslation } from "@repo/i18n";
import { Input } from "@repo/ui/components/input";

import { scalarFilterDisplay } from "../scalar-filter-display";

export interface CommaSeparatedInputProps {
  value: ExperimentDataFilterValue;
  onChange: (value: ExperimentDataFilterValue) => void;
  numericType?: string;
  exclude: boolean;
}

interface InputDraft {
  text: string;
  source: string;
  pending: string;
  edited: boolean;
}

function commaSeparatedParts(text: string): string[] {
  return text
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

function numericParts(parts: (string | number)[], exclusionType: string) {
  const values: number[] = [];
  const notNumbers: string[] = [];
  const tooPrecise: string[] = [];
  for (const part of parts) {
    const result = parseNumericExclusionToken(part, exclusionType);
    if (result.kind === "number") values.push(result.value);
    else if (result.kind === "notNumber") notNumbers.push(String(part));
    else tooPrecise.push(String(part));
  }
  return { values, notNumbers, tooPrecise };
}

export function CommaSeparatedInput({
  value,
  onChange,
  numericType,
  exclude,
}: CommaSeparatedInputProps) {
  const { t } = useTranslation("common");
  const warningId = useId();
  const formatted = scalarFilterDisplay(value);
  const [draft, setDraft] = useState<InputDraft>({
    text: formatted,
    source: formatted,
    pending: formatted,
    edited: false,
  });

  if (draft.source !== formatted) {
    const isEcho = draft.pending === formatted;
    setDraft({
      text: isEcho ? draft.text : formatted,
      source: formatted,
      pending: formatted,
      edited: isEcho && draft.edited,
    });
  }

  const exclusionType = exclude ? numericType : undefined;
  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    const text = e.target.value;
    const parts = commaSeparatedParts(text);
    let nextValue: (string | number)[] = parts;
    if (exclusionType) {
      nextValue = numericParts(parts, exclusionType).values;
    } else if (numericType) {
      nextValue = parts.map((part) => (Number.isFinite(Number(part)) ? Number(part) : part));
    }
    // Keep separators in the input when the parent echoes the parsed list back.
    setDraft({
      text,
      source: formatted,
      pending: scalarFilterDisplay(nextValue),
      edited: true,
    });
    onChange(nextValue);
  };

  const warnings = exclusionType
    ? numericParts(
        draft.edited ? commaSeparatedParts(draft.text) : Array.isArray(value) ? value : [],
        exclusionType,
      )
    : undefined;
  const hasWarning = warnings && (warnings.notNumbers.length > 0 || warnings.tooPrecise.length > 0);

  return (
    <>
      <Input
        className="h-9"
        placeholder={t("dataFilters.placeholderCommaSeparated")}
        value={draft.text}
        aria-describedby={hasWarning ? warningId : undefined}
        onChange={handleChange}
      />
      {hasWarning && (
        <div id={warningId} role="status" className="text-status-stale-foreground text-xs">
          {warnings.notNumbers.length > 0 && (
            <p>{t("dataFilters.ignoredNonNumbers", { values: warnings.notNumbers.join(", ") })}</p>
          )}
          {warnings.tooPrecise.length > 0 && (
            <p>
              {t("dataFilters.ignoredPreciseNumbers", { values: warnings.tooPrecise.join(", ") })}
            </p>
          )}
        </div>
      )}
    </>
  );
}
