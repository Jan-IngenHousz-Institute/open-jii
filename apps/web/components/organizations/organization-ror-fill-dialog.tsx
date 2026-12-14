"use client";

import { useLinkOrganizationRor } from "@/hooks/organization/useLinkOrganizationRor/useLinkOrganizationRor";
import { useState } from "react";

import type {
  OrganizationProfile,
  OrganizationRorFillField,
  OrganizationType,
} from "@repo/api/domains/organization/organization.schema";
import { zOrganizationRorFillField } from "@repo/api/domains/organization/organization.schema";
import type { RorOrganization } from "@repo/api/domains/ror/ror.schema";
import { useTranslation } from "@repo/i18n";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { Checkbox } from "@repo/ui/components/checkbox";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@repo/ui/components/table";
import { toast } from "@repo/ui/hooks/use-toast";

import { organizationTypeLabelKey } from "./organization-labels";

const FILL_FIELDS = zOrganizationRorFillField.options;

type Blocked = "rorHasNone" | "noMatchingType" | "alreadyMatches" | null;

// Addresses break anywhere so the three columns fit a phone; other values break between words.
function valueCellClass(field: OrganizationRorFillField): string {
  return field === "website" ? "wrap-anywhere whitespace-normal" : "whitespace-normal";
}

function rorFillRows(
  organization: Pick<OrganizationProfile, OrganizationRorFillField>,
  record: RorOrganization,
) {
  return FILL_FIELDS.map((field) => {
    const current = organization[field];
    const fromRor = record.fill[field];
    const blocked: Blocked =
      fromRor === null
        ? field === "type"
          ? "noMatchingType"
          : "rorHasNone"
        : fromRor === current
          ? "alreadyMatches"
          : null;
    // Ticked when it opens only where ROR fills a field the organization left empty.
    return { field, current, fromRor, blocked, isTickedByDefault: blocked === null && !current };
  });
}

/**
 * Confirms a ROR link and which of the record's details to copy. "On openJII now" is
 * the saved organization, not the settings form, because the link writes over what is
 * saved.
 */
export function OrganizationRorFillDialog({
  organization,
  record,
  onClose,
  onLinked,
  disabled,
  returnFocus,
}: {
  organization: OrganizationProfile;
  record: RorOrganization;
  onClose: () => void;
  onLinked: (profile: OrganizationProfile, fill: OrganizationRorFillField[]) => void;
  /** Holds back the link while the profile form saves, without closing the dialog. */
  disabled: boolean;
  /** Where focus goes once the dialog has closed; it has no trigger to return to. */
  returnFocus: () => void;
}) {
  const { t } = useTranslation();
  const { mutate: link, isPending } = useLinkOrganizationRor();
  const rows = rorFillRows(organization, record);
  const [ticked, setTicked] = useState<OrganizationRorFillField[]>(() =>
    rows.filter((row) => row.isTickedByDefault).map((row) => row.field),
  );

  const fieldLabel = (field: OrganizationRorFillField) => {
    switch (field) {
      case "type":
        return t("organizations.fields.type");
      case "location":
        return t("organizations.fields.location");
      case "website":
        return t("organizations.fields.website");
    }
  };
  const valueLabel = (field: OrganizationRorFillField, value: string | null) => {
    if (value === null || value === "") return t("organizations.ror.dialog.notSpecified");
    return field === "type" ? t(organizationTypeLabelKey(value as OrganizationType)) : value;
  };
  const blockedLabel = (blocked: Blocked) => {
    switch (blocked) {
      case "rorHasNone":
        return t("organizations.ror.dialog.rorHasNone");
      case "noMatchingType":
        return t("organizations.ror.dialog.noMatchingType");
      default:
        return null;
    }
  };

  const submit = (fill: OrganizationRorFillField[]) => {
    link(
      { id: organization.id, rorId: record.rorId, fill },
      {
        onSuccess: (profile) => {
          toast({ description: t("organizations.ror.linked", { name: record.name }) });
          onLinked(profile, fill);
          onClose();
        },
      },
    );
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !isPending) onClose();
      }}
    >
      <DialogContent
        className="sm:max-w-2xl"
        showCloseButton={!isPending}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t("organizations.ror.dialog.title", { name: record.name })}</DialogTitle>
          <DialogDescription>{t("organizations.ror.dialog.description")}</DialogDescription>
        </DialogHeader>

        <DialogBody>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10" />
                <TableHead>{t("organizations.ror.dialog.field")}</TableHead>
                <TableHead className="whitespace-normal">
                  {t("organizations.ror.dialog.current")}
                </TableHead>
                <TableHead className="whitespace-normal">
                  {t("organizations.ror.dialog.fromRor")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.field}>
                  <TableCell>
                    <Checkbox
                      aria-label={t("organizations.ror.dialog.fillField", {
                        field: fieldLabel(row.field),
                      })}
                      checked={ticked.includes(row.field)}
                      disabled={row.blocked !== null || isPending}
                      onCheckedChange={(checked) =>
                        setTicked((current) =>
                          checked === true
                            ? [...current, row.field]
                            : current.filter((field) => field !== row.field),
                        )
                      }
                    />
                  </TableCell>
                  <TableCell>{fieldLabel(row.field)}</TableCell>
                  <TableCell className={valueCellClass(row.field)}>
                    {valueLabel(row.field, row.current)}
                  </TableCell>
                  <TableCell className={valueCellClass(row.field)}>
                    {row.fromRor === null ? (
                      blockedLabel(row.blocked)
                    ) : (
                      <span className="flex flex-wrap items-center gap-2">
                        {valueLabel(row.field, row.fromRor)}
                        {row.blocked === "alreadyMatches" ? (
                          <Badge variant="outline">
                            {t("organizations.ror.dialog.alreadyMatches")}
                          </Badge>
                        ) : null}
                      </span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </DialogBody>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={isPending}>
            {t("common.cancel")}
          </Button>
          <Button
            variant={ticked.length > 0 ? "outline" : "default"}
            onClick={() => submit([])}
            disabled={isPending || disabled}
          >
            {t("organizations.ror.dialog.linkOnly")}
          </Button>
          {ticked.length > 0 ? (
            <Button
              onClick={() => submit(FILL_FIELDS.filter((field) => ticked.includes(field)))}
              disabled={isPending || disabled}
            >
              {t("organizations.ror.dialog.linkAndFill", { count: ticked.length })}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
