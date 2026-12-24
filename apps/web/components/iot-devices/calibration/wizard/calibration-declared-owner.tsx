"use client";

import { useOwningOrganizationLabel } from "@/components/organizations/use-owning-organization-label";

import { useTranslation } from "@repo/i18n";

interface CalibrationDeclaredOwnerProps {
  organizationId: string | null;
  /** The owner's name as the calibration gave it, for a lab the operator need not belong to. */
  organizationName?: string | null;
}

/** Names the lab a declared instrument belongs to, which need not be the calibration's. */
export function CalibrationDeclaredOwner({
  organizationId,
  organizationName,
}: CalibrationDeclaredOwnerProps) {
  const { t } = useTranslation("iot");
  const label = useOwningOrganizationLabel(organizationId);
  const organization = organizationName ?? label;

  if (organizationId === null) {
    return t("iot.calibration.connect.roleDeclaredInDeleted");
  }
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
