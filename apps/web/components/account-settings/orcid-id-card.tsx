"use client";

import { OrcidIdLink } from "@/components/people/orcid-id";
import { SettingsCard } from "@/components/shared/settings-card";
import { useLocale } from "@/hooks/useLocale";
import { IdCard } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";

import { OrcidImportDialog } from "./orcid-import/orcid-import-dialog";
import type { SavedProfile } from "./orcid-import/orcid-import-rows";

export function OrcidIdCard({
  orcidId,
  orcidImportedAt,
  profile,
  isPending = false,
}: {
  orcidId: string | null;
  orcidImportedAt: string | null;
  profile: SavedProfile | undefined;
  /** A save or pick is running, which an import started now could overtake. */
  isPending?: boolean;
}) {
  const { t } = useTranslation("account");
  const locale = useLocale();
  const securityPath = `/${locale}/platform/account/security`;
  const [isImporting, setIsImporting] = useState(false);
  const importButton = useRef<HTMLButtonElement>(null);

  if (!orcidId) {
    return (
      <SettingsCard
        icon={IdCard}
        title={t("settings.OrcidIdCard.title")}
        description={t("settings.OrcidIdCard.notConnectedDescription")}
        action={
          <Button asChild>
            <Link href={securityPath}>{t("settings.OrcidIdCard.connect")}</Link>
          </Button>
        }
      >
        <p className="text-muted-foreground text-xs">
          {t("settings.OrcidIdCard.notConnectedHelp")}
        </p>
      </SettingsCard>
    );
  }

  return (
    <SettingsCard
      icon={IdCard}
      title={t("settings.OrcidIdCard.title")}
      description={t("settings.OrcidIdCard.connectedDescription")}
      action={
        <Button asChild variant="link" size="inline" className="align-top">
          <Link href={securityPath}>{t("settings.OrcidIdCard.manageInSecurity")}</Link>
        </Button>
      }
    >
      <div className="space-y-2">
        <OrcidIdLink orcidId={orcidId} />
        <p className="text-muted-foreground text-xs">{t("settings.OrcidIdCard.help")}</p>
        <div className="flex flex-wrap items-center gap-3 pt-2">
          <Button
            ref={importButton}
            variant="outline"
            disabled={isPending}
            onClick={() => setIsImporting(true)}
          >
            {t("settings.OrcidIdCard.importButton")}
          </Button>
          <p className="text-muted-foreground text-xs">
            {orcidImportedAt
              ? t("settings.OrcidIdCard.lastImported", {
                  date: new Date(orcidImportedAt).toLocaleDateString(locale, {
                    day: "numeric",
                    month: "long",
                    year: "numeric",
                  }),
                })
              : t("settings.OrcidIdCard.importHelp")}
          </p>
        </div>
      </div>
      {isImporting && profile ? (
        <OrcidImportDialog
          // A different iD is a different record: the dialog starts over and reads it.
          key={orcidId}
          orcidId={orcidId}
          profile={profile}
          onClose={() => setIsImporting(false)}
          returnFocus={() => importButton.current?.focus()}
        />
      ) : null}
    </SettingsCard>
  );
}
