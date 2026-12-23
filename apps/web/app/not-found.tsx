import { NotFoundTheme } from "@/components/error-theme";
import { Home, Search, Sprout } from "lucide-react";
import Link from "next/link";
import React from "react";

import { defaultLocale } from "@repo/i18n";
import initTranslations from "@repo/i18n/server";
import { Button } from "@repo/ui/components/button";
import { Card, CardContent } from "@repo/ui/components/card";

/**
 * Global 404 Not Found Page
 *
 * This page is displayed when users navigate to non-existent routes. It speaks
 * the default locale: Next renders this boundary into every page, so reading the
 * URL here would make every route dynamic and none of them cacheable.
 *
 * Note: This component renders content only (no html/body tags) as those
 * are handled by the root layout to prevent hydration mismatches.
 *
 * Requirements addressed:
 * - 1.1: Custom 404 page with clear messaging
 * - 1.2: Navigation options to return to main application
 * - 1.3: Maintains application's visual design and branding
 * - 1.4: Helpful links including home page and main navigation
 * - 5.1: Content displayed in user's selected locale
 * - 5.3: Appropriate translations for error messages
 */
export default async function NotFound() {
  const { t } = await initTranslations({ locale: defaultLocale, namespaces: ["common"] });

  const publicPage = (
    <div className="text-center">
      <div className="px-[var(--public-gutter)] pt-[var(--action-top)]">
        <h1 className="text-primary text-[clamp(5rem,10vw,9rem)] leading-none">
          {t("errors.notFoundTitle")}
        </h1>
        <h2>{t("errors.notFoundHeading")}</h2>
        <p className="mx-auto mt-4">{t("errors.notFoundMessage")}</p>
      </div>
      <div className="public-wrap py-10">
        <h3>{t("errors.whereToGo")}</h3>
        <div className="action-buttons mx-auto mt-5 grid max-w-sm gap-3">
          <Link href="/" className="action-primary">
            {t("errors.goToHomepage")}
          </Link>
          <Link href="/platform">{t("errors.accessPlatform")}</Link>
          <Link href={`/${defaultLocale}#about-jii`}>{t("errors.learnAboutUs")}</Link>
        </div>
        <p className="text-muted-foreground mx-auto mt-10 text-base">{t("errors.brandTagline")}</p>
      </div>
    </div>
  );

  const fallback = (
    <div className="bg-background flex min-h-screen flex-col items-center justify-center px-4 py-16">
      <div className="w-full max-w-md text-center">
        {/* Brand Logo/Icon */}
        <div className="mb-8 flex justify-center">
          <div className="bg-primary/10 rounded-full p-6">
            <Sprout className="text-primary h-16 w-16" />
          </div>
        </div>

        {/* Error Message */}
        <div className="mb-8">
          <h1 className="text-foreground mb-4 text-6xl font-bold">{t("errors.notFoundTitle")}</h1>
          <h2 className="text-foreground mb-4 text-2xl font-semibold">
            {t("errors.notFoundHeading")}
          </h2>
          <p className="text-muted-foreground text-lg leading-relaxed">
            {t("errors.notFoundMessage")}
          </p>
        </div>

        {/* Navigation Options */}
        <Card className="mb-8">
          <CardContent>
            <h3 className="text-foreground mb-4 text-lg font-semibold">{t("errors.whereToGo")}</h3>
            <div className="space-y-3">
              {/* Home Page Link */}
              <Button asChild className="w-full" size="lg">
                <Link href={`/`} className="flex items-center justify-center gap-2">
                  <Home className="h-5 w-5" />
                  {t("errors.goToHomepage")}
                </Link>
              </Button>

              {/* Platform Link */}
              <Button asChild variant="outline" className="w-full" size="lg">
                <Link href={`/platform`} className="flex items-center justify-center gap-2">
                  <Sprout className="h-5 w-5" />
                  {t("errors.accessPlatform")}
                </Link>
              </Button>

              {/* About JII section */}
              <Button asChild variant="outline" className="w-full" size="lg">
                <Link
                  href={`/${defaultLocale}#about-jii`}
                  className="flex items-center justify-center gap-2"
                >
                  <Search className="h-5 w-5" />
                  {t("errors.learnAboutUs")}
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Footer Branding */}
        <div className="mt-12 text-center">
          <Link
            href={`/`}
            className="text-primary hover:text-primary/80 inline-flex items-center gap-2 text-xl font-bold transition-colors"
          >
            <Sprout className="h-6 w-6" />
            {t("navigation.openJII")}
          </Link>
          <p className="text-muted-foreground mt-2 text-sm">{t("errors.brandTagline")}</p>
        </div>
      </div>
    </div>
  );
  // This fallback lives above the locale provider. Pass just the two labels
  // needed by the hydrated toggle, since every route carries the fallback.
  const labels = {
    switchToLightMode: t("common.switchToLightMode"),
    switchToDarkMode: t("common.switchToDarkMode"),
  };
  return (
    <NotFoundTheme fallback={fallback} labels={labels} logo={t("navigation.openJII")}>
      {publicPage}
    </NotFoundTheme>
  );
}
