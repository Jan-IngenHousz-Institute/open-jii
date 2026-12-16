"use client";

import type { FieldChoice } from "@/components/shared/field-choice-table/field-choice-row";
import { FieldChoiceTable } from "@/components/shared/field-choice-table/field-choice-table";

import type {
  OrcidImportField,
  OrcidImportPreview,
} from "@repo/api/domains/user/orcid-import.schema";
import { useTranslation } from "@repo/i18n";
import { Alert, AlertDescription } from "@repo/ui/components/alert";
import { Button } from "@repo/ui/components/button";
import { DialogBody, DialogFooter } from "@repo/ui/components/dialog";

import { OrcidImportNotes } from "./orcid-import-notes";
import { orcidImportRows } from "./orcid-import-rows";
import type { OrcidImportRow, SavedProfile } from "./orcid-import-rows";
import { OrcidImportValue } from "./orcid-import-value";

/**
 * The rows to choose from, each with its tick, and the button that imports the ticked ones.
 * The ticks start from the rows that replace nothing.
 */
export function OrcidImportChoice({
  profile,
  preview,
  hasChanged,
  profileChanged,
  isPending,
  onCancel,
  onSubmit,
}: {
  profile: SavedProfile;
  preview: OrcidImportPreview;
  /** Says the record changed since the dialog opened. */
  hasChanged: boolean;
  /** Says the saved profile changed since the dialog opened. */
  profileChanged: boolean;
  isPending: boolean;
  onCancel: () => void;
  onSubmit: (fields: OrcidImportField[]) => void;
}) {
  const { t } = useTranslation("account");

  const fieldLabel = (field: OrcidImportField): string => {
    switch (field) {
      case "name":
        return t("settings.OrcidImport.fields.name");
      case "position":
        return t("settings.OrcidImport.fields.position");
      case "bio":
        return t("settings.OrcidImport.fields.bio");
      case "affiliation":
        return t("settings.OrcidImport.fields.affiliation");
      case "country":
        return t("settings.OrcidImport.fields.country");
      case "links":
        return t("settings.OrcidImport.fields.links");
      case "identifiers":
        return t("settings.OrcidImport.fields.identifiers");
      case "researchInterests":
        return t("settings.OrcidImport.fields.researchInterests");
    }
  };

  const choiceFor = (
    row: OrcidImportRow,
    ticked: readonly OrcidImportField[],
  ): FieldChoice<OrcidImportField> => {
    const shown = (value: OrcidImportRow["current"], held: boolean) => {
      const content = <OrcidImportValue field={row.field} value={value} held={held} />;
      // A bio keeps its line breaks.
      return row.field === "bio" ? <span className="whitespace-pre-line">{content}</span> : content;
    };
    return {
      key: row.field,
      label: fieldLabel(row.field),
      current: shown(row.current, false),
      incoming: shown(row.fromOrcid, row.state === "blocked" && row.notes.length > 0),
      state: row.state === "importable" ? "tickable" : row.state,
      notes: (
        <OrcidImportNotes
          field={row.field}
          notes={row.notes}
          removes={ticked.includes(row.field) ? row.removes : []}
        />
      ),
      startsTicked: row.isTickedByDefault,
    };
  };

  return (
    <FieldChoiceTable<OrcidImportField>
      choices={(ticked) =>
        orcidImportRows(profile, preview, ticked.includes("links")).map((row) =>
          choiceFor(row, ticked),
        )
      }
      headings={{
        field: t("settings.OrcidImport.fieldColumn"),
        current: t("settings.OrcidImport.currentColumn"),
        incoming: t("settings.OrcidImport.fromOrcidColumn"),
      }}
      tickLabel={(field) => t("settings.OrcidImport.importRow", { field })}
      alreadyMatches={t("settings.OrcidImport.alreadyMatches")}
      disabled={isPending}
    >
      {({ table, selected }) => (
        <>
          <DialogBody className="space-y-4">
            {hasChanged ? (
              <Alert>
                <AlertDescription>{t("settings.OrcidImport.changed")}</AlertDescription>
              </Alert>
            ) : null}
            {profileChanged ? (
              <Alert>
                <AlertDescription>{t("settings.OrcidImport.profileChanged")}</AlertDescription>
              </Alert>
            ) : null}
            {table}
          </DialogBody>

          <DialogFooter>
            <Button variant="outline" onClick={onCancel} disabled={isPending}>
              {t("settings.cancel")}
            </Button>
            <Button
              onClick={() => onSubmit(selected)}
              disabled={selected.length === 0 || isPending}
            >
              {t("settings.OrcidImport.importFields", { count: selected.length })}
            </Button>
          </DialogFooter>
        </>
      )}
    </FieldChoiceTable>
  );
}
