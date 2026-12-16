"use client";

import { OrganizationRorChip } from "@/components/organizations/organization-ror-chip";
import { useLocale } from "@/hooks/useLocale";
import type { ReactNode } from "react";

import type { OrcidImportField } from "@repo/api/domains/user/orcid-import.schema";
import { useTranslation } from "@repo/i18n";

import type { RowNote, RowValue } from "./orcid-import-rows";

// A value ORCID holds but openJII cannot take is shown cut, so a long one does not fill the row.
const HELD_VALUE_MAX = 80;

function cut(text: string): string {
  return text.length > HELD_VALUE_MAX ? `${text.slice(0, HELD_VALUE_MAX).trimEnd()}…` : text;
}

function countryName(code: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

function useListFormat() {
  const locale = useLocale();
  return (items: string[]) =>
    new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(items);
}

/** One side of a row. `held` is a value ORCID holds but openJII cannot take, shown cut. */
export function OrcidImportValue({
  field,
  value,
  held,
}: {
  field: OrcidImportField;
  value: RowValue;
  held: boolean;
}): ReactNode {
  const { t } = useTranslation("account");
  const locale = useLocale();

  const emptyLabel = (): string => {
    switch (field) {
      case "bio":
        return t("settings.OrcidImport.empty");
      case "links":
      case "identifiers":
      case "researchInterests":
        return t("settings.OrcidImport.none");
      case "name":
      case "position":
      case "affiliation":
      case "country":
        return t("settings.OrcidImport.notSet");
    }
  };

  switch (value.kind) {
    case "text":
      if (value.text === null || value.text.trim() === "") return emptyLabel();
      return held ? cut(value.text) : value.text;
    case "nameParts":
      return (
        <span className="flex flex-col">
          <span>{t("settings.OrcidImport.firstNameLine", { name: value.firstName })}</span>
          <span>{t("settings.OrcidImport.lastNameLine", { name: value.lastName })}</span>
        </span>
      );
    case "affiliation":
      if (value.text === null || value.text.trim() === "") return emptyLabel();
      return (
        <span className="inline-flex flex-wrap items-center gap-2">
          {held ? cut(value.text) : value.text}
          {value.rorId ? (
            <OrganizationRorChip rorId={value.rorId} organizationName={value.text} />
          ) : null}
        </span>
      );
    case "country":
      if (value.code === null) return emptyLabel();
      return held ? value.code : countryName(value.code, locale);
    case "list":
      return value.items.length === 0 ? emptyLabel() : value.items.join(", ");
    case "links":
      if (value.links.length === 0) return emptyLabel();
      return (
        <span className="flex w-full min-w-0 flex-col gap-2">
          {value.links.map((link, index) => (
            <span key={`${index}-${link.url}`} className="flex min-w-0 flex-col">
              <span>{link.label}</span>
              {/* Cut to one line; the full address stays in the text and on hover. */}
              <span className="text-muted-foreground block truncate text-xs" title={link.url}>
                {link.url}
              </span>
            </span>
          ))}
        </span>
      );
    default: {
      const unhandled: never = value;
      return unhandled;
    }
  }
}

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
  const list = useListFormat();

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
