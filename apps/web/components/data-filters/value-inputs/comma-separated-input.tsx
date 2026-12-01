"use client";

import type { ChangeEvent } from "react";
import { useId, useState } from "react";

import type { ExperimentDataFilterValue } from "@repo/api/domains/experiment/data/experiment-data.schema";
import type { getColumnKind } from "@repo/api/transforms/column-type-utils";
import { useTranslation } from "@repo/i18n";
import { Input } from "@repo/ui/components/input";

import { scalarFilterDisplay } from "../scalar-filter-display";

export interface CommaSeparatedInputProps {
  value: ExperimentDataFilterValue;
  onChange: (value: ExperimentDataFilterValue) => void;
  kind: ReturnType<typeof getColumnKind>;
  warnAboutNonNumbers?: boolean;
}

function commaSeparatedParts(text: string): string[] {
  return text
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

function isUnsafeInteger(part: string): boolean {
  const number = Number(part);
  return (/^[+-]?\d+$/.test(part) || Number.isInteger(number)) && !Number.isSafeInteger(number);
}

export function CommaSeparatedInput({
  value,
  onChange,
  kind,
  warnAboutNonNumbers = false,
}: CommaSeparatedInputProps) {
  const { t } = useTranslation("common");
  const warningId = useId();
  const formatted = scalarFilterDisplay(value);
  const [draft, setDraft] = useState({
    text: formatted,
    source: formatted,
    pending: formatted,
    ignoredIntegers: [] as string[],
  });

  if (draft.source !== formatted) {
    setDraft({
      text: draft.pending === formatted ? draft.text : formatted,
      source: formatted,
      pending: formatted,
      ignoredIntegers: draft.pending === formatted ? draft.ignoredIntegers : [],
    });
  }

  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    const text = e.target.value;
    const parts = commaSeparatedParts(text);
    const ignoredIntegers = kind === "numeric" ? parts.filter(isUnsafeInteger) : [];
    const nextValue =
      kind === "numeric"
        ? parts
            .filter((part) => !isUnsafeInteger(part))
            .map((part) => (Number.isFinite(Number(part)) ? Number(part) : part))
        : parts;
    // Keep separators in the input when the parent echoes the parsed list back.
    setDraft({ text, source: formatted, pending: scalarFilterDisplay(nextValue), ignoredIntegers });
    onChange(nextValue);
  };

  const ignoredNonNumbers =
    warnAboutNonNumbers && kind === "numeric"
      ? commaSeparatedParts(draft.text).filter((part) => !Number.isFinite(Number(part)))
      : [];
  const hasWarning = ignoredNonNumbers.length > 0 || draft.ignoredIntegers.length > 0;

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
          {ignoredNonNumbers.length > 0 && (
            <p>{t("dataFilters.ignoredNonNumbers", { values: ignoredNonNumbers.join(", ") })}</p>
          )}
          {draft.ignoredIntegers.length > 0 && (
            <p>
              {t("dataFilters.ignoredUnsafeIntegers", { values: draft.ignoredIntegers.join(", ") })}
            </p>
          )}
        </div>
      )}
    </>
  );
}
