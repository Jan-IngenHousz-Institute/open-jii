"use client";

import { useTranslation } from "@repo/i18n";
import { PublicThemeToggle as ThemeToggle } from "@repo/ui/components/public-site/public-theme-toggle";

interface PublicThemeToggleProps {
  className?: string;
  showLabel?: boolean;
}

/** The light and dark button of the public pages, with the website's words. */
export function PublicThemeToggle(props: PublicThemeToggleProps) {
  const { t } = useTranslation();
  return (
    <ThemeToggle
      {...props}
      labels={{
        switchToLight: t("common.switchToLightMode"),
        switchToDark: t("common.switchToDarkMode"),
      }}
    />
  );
}
