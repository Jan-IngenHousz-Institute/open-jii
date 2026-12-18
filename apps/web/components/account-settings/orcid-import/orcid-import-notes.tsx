"use client";

import { formatList } from "@/components/calibrations/format-list";
import { useLocale } from "@/hooks/useLocale";

import type { OrcidImportField } from "@repo/api/domains/user/orcid-import.schema";
import { useTranslation } from "@repo/i18n";

import type { RowNote } from "./orcid-import-rows";

/**
 * The lines beneath a row's ORCID value: its notes, then what a ticked list would drop. Pass
 * `removes` only while the row is ticked.
 */
export function OrcidImportNotes({
  field,
  notes,
  removes,
}: {
  field: OrcidImportField;
  notes: RowNote[];
  removes: string[];
}) {
  const { t } = useTranslation("account");
  const locale = useLocale();
  const list = (items: string[]) => formatList(locale, items);

  const noteText = (note: RowNote): string => {
    switch (note.kind) {
      case "incomplete_name":
        return t("settings.OrcidImport.incompleteName");
      case "too_long":
        return t("settings.OrcidImport.tooLong", { max: note.max });
      case "unknown_country":
        return t("settings.OrcidImport.unknownCountry", { country: note.country });
      case "left_out":
        return t("settings.OrcidImport.leftOut", { count: note.count });
      case "positionHint":
        return t("settings.OrcidImport.positionHint");
      case "identifiersAdded":
        return t("settings.OrcidImport.identifiersAdded");
      case "identifiersSomeFit":
        return t("settings.OrcidImport.someFit", {
          count: note.labels.length,
          labels: list(note.labels),
        });
      case "linksFull":
        return t("settings.OrcidImport.linksFull");
      case "orcidLinksFull":
        return t("settings.OrcidImport.orcidLinksFull");
    }
  };

  const removedText = () =>
    field === "links"
      ? t("settings.OrcidImport.linksRemoved", { count: removes.length, items: list(removes) })
      : t("settings.OrcidImport.interestsRemoved", {
          count: removes.length,
          items: list(removes),
        });

  return (
    <>
      {notes.map((note) => (
        <span key={note.kind} className="text-muted-foreground mt-1 block text-xs">
          {noteText(note)}
        </span>
      ))}
      {removes.length > 0 ? (
        <span className="text-muted-foreground mt-1 block text-xs">{removedText()}</span>
      ) : null}
    </>
  );
}
