"use client";

import Link from "next/link";

import { useTranslation } from "@repo/i18n";
import { badgeVariants } from "@repo/ui/components/badge";
import { cn } from "@repo/ui/lib/utils";

export function rorRecordUrl(rorId: string): string {
  return `https://ror.org/${rorId}`;
}

/** The organization's ROR record, as a small outline chip that opens it in a new tab. */
export function OrganizationRorChip({
  rorId,
  organizationName,
}: {
  rorId: string;
  organizationName: string;
}) {
  const { t } = useTranslation();

  return (
    <Link
      href={rorRecordUrl(rorId)}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={t("organizations.ror.chipLabel", { organization: organizationName })}
      // A directory row opens the organization on click; the chip opens ROR instead.
      onClick={(event) => event.stopPropagation()}
      className={cn(badgeVariants({ variant: "outline" }))}
    >
      {t("organizations.ror.chip")}
    </Link>
  );
}
