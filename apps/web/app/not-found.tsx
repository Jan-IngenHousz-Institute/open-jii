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

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="flex min-h-screen flex-col items-center justify-center bg-background px-4 py-16"
    >
      <div className="w-full max-w-md text-center">
        {/* Brand Logo/Icon */}
        <div className="mb-8 flex justify-center">
          <div className="rounded-full bg-primary/10 p-6">
            <Sprout className="h-16 w-16 text-primary" />
          </div>
        </div>

        {/* Error Message */}
        <div className="mb-8">
          <h1 className="mb-4 text-6xl font-bold text-foreground">{t("errors.notFoundTitle")}</h1>
          <h2 className="mb-4 text-2xl font-semibold text-foreground">
            {t("errors.notFoundHeading")}
          </h2>
          <p className="text-lg leading-relaxed text-muted-foreground">
            {t("errors.notFoundMessage")}
          </p>
        </div>

        {/* Navigation Options */}
        <Card className="mb-8">
          <CardContent>
            <h3 className="mb-4 text-lg font-semibold text-foreground">{t("errors.whereToGo")}</h3>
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
            className="inline-flex items-center gap-2 text-xl font-bold text-primary transition-colors hover:text-primary/80"
          >
            <Sprout className="h-6 w-6" />
            {t("navigation.openJII")}
          </Link>
          <p className="mt-2 text-sm text-muted-foreground">{t("errors.brandTagline")}</p>
        </div>
      </div>
    </main>
  );
}
