"use client";

import { OrcidIdLink } from "@/components/people/orcid-id";
import { isOrcidRecordChanged, isProfileListChanged } from "@/hooks/profile/orcid-import-error";
import { useImportFromOrcid } from "@/hooks/profile/useImportFromOrcid/useImportFromOrcid";
import { useOrcidImport } from "@/hooks/profile/useOrcidImport/useOrcidImport";
import { useState } from "react";

import type {
  ImportFromOrcidBody,
  OrcidImportField,
  OrcidImportPreview,
} from "@repo/api/domains/user/orcid-import.schema";
import { useTranslation } from "@repo/i18n";
import { Trans } from "@repo/i18n/client";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import { toast } from "@repo/ui/hooks/use-toast";

import { OrcidImportChoice } from "./orcid-import-choice";
import { isNothingPublic } from "./orcid-import-rows";
import type { SavedProfile } from "./orcid-import-rows";
import { OrcidImportStatus } from "./orcid-import-status";
import type { OrcidImportStatusKind } from "./orcid-import-status";

/**
 * Imports the ticked fields of the person's public ORCID record into their profile. The record
 * is read afresh on opening, and again on Try again or after the import is refused because it
 * changed; the rows and ticks then start over. "On openJII now" is the saved profile, because
 * the import writes over what is saved.
 */
export function OrcidImportDialog({
  orcidId,
  profile,
  onClose,
  returnFocus,
}: {
  orcidId: string;
  profile: SavedProfile;
  onClose: () => void;
  /** Where focus goes once the dialog has closed. */
  returnFocus: () => void;
}) {
  const { t } = useTranslation("account");
  const { read, refetch } = useOrcidImport();
  const { mutate: importFields, isPending } = useImportFromOrcid();
  const [hasChanged, setHasChanged] = useState(false);
  const [round, setRound] = useState(0);

  const readAgain = () => {
    setRound((current) => current + 1);
    void refetch();
  };

  const submit = (preview: OrcidImportPreview, fields: OrcidImportField[]) => {
    const writesLinks = fields.includes("links") || fields.includes("identifiers");
    const body: ImportFromOrcidBody = {
      fields,
      shown: preview.record,
      ...(writesLinks ? { expectedLinks: profile.links } : {}),
      ...(fields.includes("researchInterests")
        ? { expectedResearchInterests: profile.researchInterests }
        : {}),
    };
    importFields(body, {
      onSuccess: () => {
        toast({ description: t("settings.OrcidImport.imported", { count: fields.length }) });
        onClose();
      },
      onError: (error) => {
        if (isOrcidRecordChanged(error)) {
          setHasChanged(true);
          readAgain();
        } else if (isProfileListChanged(error)) {
          onClose();
        }
      },
    });
  };

  // The table shows only for a record with something public; otherwise a status takes its place.
  const offered = read.status === "ready" && !isNothingPublic(read.preview) ? read.preview : null;
  const status: OrcidImportStatusKind = read.status === "ready" ? "nothingPublic" : read.status;

  const handleOpenChange = (next: boolean) => {
    if (!next && !isPending) onClose();
  };

  const handleCloseAutoFocus = (event: Event) => {
    event.preventDefault();
    returnFocus();
  };

  return (
    <Dialog open onOpenChange={handleOpenChange}>
      <DialogContent
        // Someone's own record: analytics captures no click in here, and replay masks it.
        className="ph-no-capture sm:max-w-3xl"
        showCloseButton={!isPending}
        {...(offered ? {} : { "aria-describedby": undefined })}
        onCloseAutoFocus={handleCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle>{t("settings.OrcidImport.title")}</DialogTitle>
          {offered ? (
            <DialogDescription>
              <Trans
                t={t}
                i18nKey="settings.OrcidImport.description"
                components={{ orcid: <OrcidIdLink orcidId={orcidId} inline /> }}
              />
            </DialogDescription>
          ) : null}
        </DialogHeader>

        {offered ? (
          <OrcidImportChoice
            key={round}
            profile={profile}
            preview={offered}
            hasChanged={hasChanged}
            isPending={isPending}
            onCancel={onClose}
            onSubmit={(fields) => submit(offered, fields)}
          />
        ) : (
          <OrcidImportStatus status={status} onClose={onClose} onTryAgain={readAgain} />
        )}
      </DialogContent>
    </Dialog>
  );
}
