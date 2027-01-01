"use client";

import type { ComponentReleaseNoteFieldsFragment } from "@repo/cms/lib/__generated/sdk";
import { useTranslation } from "@repo/i18n";

import { getCategoryMeta } from "./category";

const SURFACES: Record<string, ("web" | "mobile")[]> = {
  web: ["web"],
  mobile: ["mobile"],
  both: ["web", "mobile"],
};

/** What kind of release it is and which apps it is for, in words: "New feature, Web, Mobile". */
export function useReleaseFacts() {
  const { t } = useTranslation("navigation");
  return ({ category, surfaces }: ComponentReleaseNoteFieldsFragment) =>
    [
      t(getCategoryMeta(category).labelKey),
      ...(SURFACES[surfaces ?? ""] ?? []).map((surface) => t(`whatsNew.surface.${surface}`)),
    ].join(", ");
}
