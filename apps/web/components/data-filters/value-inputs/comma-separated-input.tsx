"use client";

import type { ChangeEvent } from "react";
import { useId, useState } from "react";

import type { ExperimentDataFilterValue } from "@repo/api/domains/experiment/data/experiment-data.schema";
import type { getColumnKind } from "@repo/api/transforms/column-type-utils";
import { parseNumericFilterToken } from "@repo/api/transforms/numeric-filter-token";
import { useTranslation } from "@repo/i18n";
import { Input } from "@repo/ui/components/input";

import { scalarFilterDisplay } from "../scalar-filter-display";

export interface CommaSeparatedInputProps {
  value: ExperimentDataFilterValue;
  onChange: (value: ExperimentDataFilterValue) => void;
  kind: ReturnType<typeof getColumnKind>;
}

function commaSeparatedParts(text: string): string[] {
  return text
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

function numericParts(parts: string[]) {
  const values: number[] = [];
  const notNumbers: string[] = [];
  const tooPrecise: string[] = [];
  for (const part of parts) {
    const result = parseNumericFilterToken(part);
    if (result.kind === "number") values.push(result.value);
    else if (result.kind === "notNumber") notNumbers.push(part);
    else tooPrecise.push(part);
  }
  return { values, notNumbers, tooPrecise };
}

export function CommaSeparatedInput({ value, onChange, kind }: CommaSeparatedInputProps) {
  const { t } = useTranslation("common");
  const warningId = useId();
  const formatted = scalarFilterDisplay(value);
  const [draft, setDraft] = useState({
    text: formatted,
    source: formatted,
    pending: formatted,
  });

  if (draft.source !== formatted) {
    setDraft({
      text: draft.pending === formatted ? draft.text : formatted,
      source: formatted,
      pending: formatted,
    });
  }

  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    const text = e.target.value;
    const parts = commaSeparatedParts(text);
    const nextValue = kind === "numeric" ? numericParts(parts).values : parts;
    // Keep separators in the input when the parent echoes the parsed list back.
    setDraft({ text, source: formatted, pending: scalarFilterDisplay(nextValue) });
    onChange(nextValue);
  };

  const warnings = kind === "numeric" ? numericParts(commaSeparatedParts(draft.text)) : undefined;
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
