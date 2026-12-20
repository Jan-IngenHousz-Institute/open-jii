"use client";

import { useOwningOrganizationLabel } from "@/components/organizations/use-owning-organization-label";

import { useTranslation } from "@repo/i18n";

interface CalibrationDeclaredOwnerProps {
  organizationId: string;
}

/** Names the lab a declared instrument belongs to, which need not be the calibration's. */
export function CalibrationDeclaredOwner({ organizationId }: CalibrationDeclaredOwnerProps) {
  const { t } = useTranslation("iot");
  const organization = useOwningOrganizationLabel(organizationId);

  if (organization === null) {
    return null;
  }

  return (
    <>
      {t("iot.calibration.connect.roleDeclaredIn")}{" "}
      <span className="font-medium">{organization}</span>
    </>
  );
}
