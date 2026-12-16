"use client";

import { OrcidIdIcon } from "@/components/people/orcid-id";
import { CircleAlert, ExternalLink, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { env } from "~/env";

import { useTranslation } from "@repo/i18n";
import { Alert, AlertDescription } from "@repo/ui/components/alert";
import { Button } from "@repo/ui/components/button";
import { DialogBody, DialogFooter } from "@repo/ui/components/dialog";
import { Spinner } from "@repo/ui/components/spinner";

export type OrcidImportStatusKind = "reading" | "nothingPublic" | "unreachable" | "failed";

/** What the dialog shows in place of the table: the read under way, or why there is none. */
export function OrcidImportStatus({
  status,
  onClose,
  onTryAgain,
}: {
  status: OrcidImportStatusKind;
  onClose: () => void;
  onTryAgain: () => void;
}) {
  const { t } = useTranslation("account");

  const body = (): ReactNode => {
    switch (status) {
      case "reading":
        return (
          <p className="text-muted-foreground flex items-center gap-2 text-sm">
            <Spinner aria-hidden />
            {t("settings.OrcidImport.reading")}
          </p>
        );
      case "nothingPublic":
        return (
          <div className="flex flex-col items-center gap-3 py-4 text-center">
            <OrcidIdIcon size={32} />
            <p className="text-sm font-semibold">{t("settings.OrcidImport.nothingPublicTitle")}</p>
            <p className="text-muted-foreground text-sm">
              {t("settings.OrcidImport.nothingPublicText")}
            </p>
          </div>
        );
      case "unreachable":
      case "failed":
        return (
          <Alert variant="destructive">
            <CircleAlert aria-hidden />
            <AlertDescription>
              {status === "unreachable"
                ? t("settings.OrcidImport.unreachable")
                : t("settings.OrcidImport.readFailed")}
            </AlertDescription>
          </Alert>
        );
      default: {
        const unhandled: never = status;
        return unhandled;
      }
    }
  };

  return (
    <>
      <DialogBody>{body()}</DialogBody>
      <DialogFooter>
        {status === "nothingPublic" ? (
          <Button variant="outline" asChild>
            <a href={env.NEXT_PUBLIC_ORCID_URL} target="_blank" rel="noopener noreferrer">
              {t("settings.OrcidImport.openOrcid")}
              <ExternalLink aria-hidden />
            </a>
          </Button>
        ) : (
          <Button variant="outline" onClick={onClose}>
            {status === "reading" ? t("settings.cancel") : t("settings.OrcidImport.close")}
          </Button>
        )}
        {status === "reading" ? null : (
          <Button onClick={onTryAgain}>
            <RefreshCw aria-hidden />
            {t("settings.OrcidImport.tryAgain")}
          </Button>
        )}
      </DialogFooter>
    </>
  );
}
