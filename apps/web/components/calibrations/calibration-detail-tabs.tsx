"use client";

import {
  resourceCollaboratorsPath,
  resourceDetailPath,
} from "@/components/sharing/resource-routes";
import { useLocale } from "@/hooks/useLocale";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { useTranslation } from "@repo/i18n";
import { NavTabs, NavTabsList, NavTabsTrigger } from "@repo/ui/components/nav-tabs";

interface CalibrationDetailTabsProps {
  definitionId: string;
  /** `can(share)` from the detail response; earns the Collaborators route. */
  canShare: boolean;
  /** Below `share`, Collaborators is still the only place to give up a direct grant. */
  canLeave: boolean;
  children: React.ReactNode;
}

/**
 * Overview and Collaborators as every resource has them, plus Runs, which every reader of
 * the calibration sees. A reader without share or leave rights still gets the strip for it.
 */
export function CalibrationDetailTabs({
  definitionId,
  canShare,
  canLeave,
  children,
}: CalibrationDetailTabsProps) {
  const { t } = useTranslation();
  const { t: tIot } = useTranslation("iot");
  const pathname = usePathname();
  const locale = useLocale();

  const detailPath = resourceDetailPath(locale, "calibration_definition", definitionId);
  const hasCollaborators = canShare || canLeave;
  const activeTab = pathname.endsWith("/collaborators")
    ? "collaborators"
    : pathname.endsWith("/runs")
      ? "runs"
      : "overview";

  return (
    <NavTabs value={activeTab} className="flex w-full flex-1 flex-col">
      <NavTabsList>
        <NavTabsTrigger value="overview" asChild>
          <Link href={detailPath}>{t("common.overview")}</Link>
        </NavTabsTrigger>
        <NavTabsTrigger value="runs" asChild>
          <Link href={`${detailPath}/runs`}>{tIot("iot.calibration.runsTab.tab")}</Link>
        </NavTabsTrigger>
        {hasCollaborators && (
          <NavTabsTrigger value="collaborators" asChild>
            <Link href={resourceCollaboratorsPath(locale, "calibration_definition", definitionId)}>
              {t("sharing.collaboratorsTab")}
            </Link>
          </NavTabsTrigger>
        )}
      </NavTabsList>

      <div className="mt-6 flex flex-1 flex-col">{children}</div>
    </NavTabs>
  );
}
