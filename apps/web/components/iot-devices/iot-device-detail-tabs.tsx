"use client";

import { useIsCalibrationEnabled } from "@/components/calibrations/calibration-flag-context";
import { WorkspaceBand } from "@/components/workspace-band";
import { useLocale } from "@/hooks/useLocale";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { allowsDeviceAction } from "@repo/api/domains/iot/device-actions";
import { useTranslation } from "@repo/i18n";
import { NavTabs, NavTabsList, NavTabsTrigger } from "@repo/ui/components/nav-tabs";

/**
 * Placeholder tabs are real routes too, keeping direct links and browser history
 * consistent instead of mixing navigation with local tab state.
 */
const DEVICE_TABS = [
  { value: "overview", segment: "" },
  { value: "credentials", segment: "credentials" },
  { value: "onboarding", segment: "onboarding" },
  { value: "firmware", segment: "firmware" },
  { value: "calibration", segment: "calibration" },
  { value: "collaborators", segment: "collaborators" },
  { value: "lineage", segment: "lineage" },
  { value: "monitoring", segment: "monitoring" },
] as const;

interface IotDeviceDetailTabsProps {
  deviceId: string;
  /** Phones have no certificate lifecycle and no config to deliver. */
  isMobileFamily: boolean;
  /** From `familyHoldsCredentials`: whether the family is ever issued a certificate. */
  holdsCredentials: boolean;
  /** Only families whose firmware JII builds have a release line to show. */
  hasManagedFirmware: boolean;
  /** Hides a Collaborators route that would immediately redirect without share/leave access. */
  canShare: boolean;
  /** `capabilities.canLeave`: the caller holds a direct grant they could give up. */
  canLeave: boolean;
  /** Gates real AWS certificate issue/rotate/revoke controls that require `manage`. */
  canManage: boolean;
  /** Sits at the end of the tab row rather than above it. */
  actions?: React.ReactNode;
  children: React.ReactNode;
}

/**
 * Routes let each tab own its entire surface, so credentials and danger-zone
 * controls are absent—not merely hidden—elsewhere, while links/back still work.
 */
export function IotDeviceDetailTabs({
  deviceId,
  isMobileFamily,
  holdsCredentials,
  hasManagedFirmware,
  canShare,
  canLeave,
  canManage,
  actions,
  children,
}: IotDeviceDetailTabsProps) {
  const { t } = useTranslation("iot");
  const pathname = usePathname();
  const locale = useLocale();
  const isCalibrationEnabled = useIsCalibrationEnabled();

  const basePath = `/${locale}/platform/devices/${deviceId}`;
  const mayManageCredentials = allowsDeviceAction({ canManage }, "manageCredentials");
  const mayOnboard = allowsDeviceAction({ canManage }, "onboard");
  const tabs = DEVICE_TABS.filter((tab) => {
    if (tab.value === "collaborators") return canShare || canLeave;
    if (tab.value === "credentials") return mayManageCredentials && holdsCredentials;
    // Hidden, not shown-then-redirected: gating parity with Credentials.
    if (tab.value === "onboarding") return mayOnboard && !isMobileFamily;
    if (tab.value === "firmware") return hasManagedFirmware;
    // A phone has no coefficients to write.
    if (tab.value === "calibration") return isCalibrationEnabled && !isMobileFamily;
    return true;
  });
  // Match all routes first so a filtered-out tab does not highlight Overview.
  const urlTab = DEVICE_TABS.find(
    (tab) => tab.segment !== "" && pathname.endsWith(`/${tab.segment}`),
  );
  const activeTab = urlTab
    ? tabs.some((tab) => tab.value === urlTab.value)
      ? urlTab.value
      : ""
    : "overview";

  return (
    <NavTabs value={activeTab} className="mt-8 flex w-full min-w-0 flex-1 flex-col">
      <div className="flex min-w-0 items-end gap-3">
        <div className="min-w-0 flex-1">
          <NavTabsList>
            {tabs.map((tab) => (
              <NavTabsTrigger key={tab.value} value={tab.value} asChild>
                <Link href={tab.segment ? `${basePath}/${tab.segment}` : basePath}>
                  {t(`iot.devices.detailTabs.${tab.value}`)}
                </Link>
              </NavTabsTrigger>
            ))}
          </NavTabsList>
        </div>
        {actions === undefined ? null : <div className="shrink-0">{actions}</div>}
      </div>

      <WorkspaceBand className="mt-6">{children}</WorkspaceBand>
    </NavTabs>
  );
}
