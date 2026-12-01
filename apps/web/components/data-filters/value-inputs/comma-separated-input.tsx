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
  invalid?: boolean;
  errorMessageId?: string;
}

export function CommaSeparatedInput({
  value,
  onChange,
  kind,
  invalid = false,
  errorMessageId,
}: CommaSeparatedInputProps) {
  const { t } = useTranslation("common");
  const inlineErrorId = useId();
  const showInlineError = invalid && !errorMessageId;
  const formatted = scalarFilterDisplay(value);
  const [draft, setDraft] = useState({ text: formatted, source: formatted, pending: formatted });

  if (draft.source !== formatted) {
    setDraft({
      text: draft.pending === formatted ? draft.text : formatted,
      source: formatted,
      pending: formatted,
    });
  }

  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    const text = e.target.value;
    const parts = text
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    const nextValue =
      kind === "numeric"
        ? parts.map((part) => (Number.isFinite(Number(part)) ? Number(part) : part))
        : parts;
    // Keep separators in the input when the parent echoes the parsed list back.
    setDraft({ text, source: formatted, pending: scalarFilterDisplay(nextValue) });
    onChange(nextValue);
  };

  return (
    <>
      <Input
        className="h-9"
        placeholder={t("dataFilters.placeholderCommaSeparated")}
        value={draft.text}
        aria-invalid={invalid || errorMessageId ? true : undefined}
        aria-describedby={showInlineError ? inlineErrorId : errorMessageId}
        onChange={handleChange}
      />
      {showInlineError && (
        <p id={inlineErrorId} role="alert" className="text-destructive text-xs">
          {t("dataFilters.invalidNumberList")}
        </p>
      )}
    </>
  );
}
