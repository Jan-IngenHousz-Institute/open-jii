"use client";

import { useState } from "react";

import type {
  OrcidImportField,
  OrcidImportPreview,
} from "@repo/api/domains/user/orcid-import.schema";
import { useTranslation } from "@repo/i18n";
import { Alert, AlertDescription } from "@repo/ui/components/alert";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { Checkbox } from "@repo/ui/components/checkbox";
import { DialogBody, DialogFooter } from "@repo/ui/components/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@repo/ui/components/table";
import { cva } from "@repo/ui/lib/utils";

import { OrcidImportNotes, OrcidImportValue } from "./orcid-import-cells";
import { defaultTicks, orcidImportRows } from "./orcid-import-rows";
import type { SavedProfile } from "./orcid-import-rows";

// A bio keeps its line breaks; other values wrap between words.
const valueCellVariants = cva("wrap-anywhere align-top", {
  variants: {
    lines: {
      kept: "whitespace-pre-line",
      wrapped: "whitespace-normal",
    },
  },
  defaultVariants: { lines: "wrapped" },
});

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
  const [ticked, setTicked] = useState<OrcidImportField[]>(() => defaultTicks(profile, preview));
  const rows = orcidImportRows(profile, preview, ticked.includes("links"));
  // A row that can no longer be ticked, such as identifiers with no room left, drops its tick.
  const selected = rows
    .filter((row) => row.state === "importable" && ticked.includes(row.field))
    .map((row) => row.field);

  const setRowTicked = (field: OrcidImportField, checked: boolean) =>
    setTicked((current) =>
      checked ? [...current, field] : current.filter((other) => other !== field),
    );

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

  return (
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
        {/* Fixed columns, so a long link address is cut rather than widening the table. */}
        <Table className="table-fixed">
          <TableHeader>
            <TableRow>
              <TableHead className="w-28 whitespace-normal sm:w-36">
                {t("settings.OrcidImport.fieldColumn")}
              </TableHead>
              <TableHead className="w-1/3 whitespace-normal">
                {t("settings.OrcidImport.currentColumn")}
              </TableHead>
              <TableHead className="whitespace-normal">
                {t("settings.OrcidImport.fromOrcidColumn")}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => {
              const isTicked = selected.includes(row.field);
              return (
                <TableRow key={row.field} muted={row.state !== "importable"}>
                  {/* The tick shares the field's cell, so the table fits a phone. */}
                  <TableCell className="whitespace-normal align-top">
                    <span className="flex items-start gap-2">
                      <Checkbox
                        aria-label={t("settings.OrcidImport.importRow", {
                          field: fieldLabel(row.field),
                        })}
                        checked={isTicked}
                        disabled={row.state !== "importable" || isPending}
                        onCheckedChange={(checked) => setRowTicked(row.field, checked === true)}
                      />
                      {fieldLabel(row.field)}
                    </span>
                  </TableCell>
                  <TableCell
                    className={valueCellVariants({
                      lines: row.field === "bio" ? "kept" : "wrapped",
                    })}
                  >
                    <OrcidImportValue field={row.field} value={row.current} held={false} />
                  </TableCell>
                  <TableCell
                    className={valueCellVariants({
                      lines: row.field === "bio" ? "kept" : "wrapped",
                    })}
                  >
                    <span className="flex flex-wrap items-center gap-2">
                      <OrcidImportValue
                        field={row.field}
                        value={row.fromOrcid}
                        held={row.state === "blocked" && row.notes.length > 0}
                      />
                      {row.state === "matches" ? (
                        <Badge variant="outline">{t("settings.OrcidImport.alreadyMatches")}</Badge>
                      ) : null}
                    </span>
                    <OrcidImportNotes
                      field={row.field}
                      notes={row.notes}
                      removes={isTicked ? row.removes : []}
                    />
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </DialogBody>

      <DialogFooter>
        <Button variant="outline" onClick={onCancel} disabled={isPending}>
          {t("settings.cancel")}
        </Button>
        <Button onClick={() => onSubmit(selected)} disabled={selected.length === 0 || isPending}>
          {t("settings.OrcidImport.importFields", { count: selected.length })}
        </Button>
      </DialogFooter>
    </>
  );
}
