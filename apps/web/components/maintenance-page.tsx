"use client";

import { Clock, Sprout } from "lucide-react";
import Link from "next/link";
import { useIsHydrated } from "~/hooks/useIsHydrated";
import { isOAuthRequestDocument } from "~/lib/oauth-request-url";

import { useTranslation } from "@repo/i18n";

import { QuietOpening } from "./public-site/quiet-opening";

function TranslatedOpening() {
  const { t } = useTranslation();
  return (
    <QuietOpening title={t("errors.maintenanceTitle")}>
      <p>{t("errors.maintenanceMessage")}</p>
    </QuietOpening>
  );
}

export function MaintenancePage({
  launched = false,
  standalone = false,
}: {
  launched?: boolean;
  standalone?: boolean;
}) {
  const hydrated = useIsHydrated();
  const HomeLink = standalone || !hydrated || isOAuthRequestDocument() ? "a" : Link;

  if (launched) {
    return (
      <>
        {/* The standalone document has no header above the opening, and knows no language. */}
        {standalone ? (
          <div className="public-wrap pt-16">
            <h1 className="mb-4 text-4xl leading-tight tracking-tight">We&apos;ll be back soon</h1>
            <p>We&apos;re currently performing maintenance. Please check back in a little while.</p>
          </div>
        ) : (
          <TranslatedOpening />
        )}
        <div className="public-wrap min-h-[30svh] py-12">
          <HomeLink
            href="/"
            className="inline-flex min-h-11 items-center gap-2 text-xl font-semibold"
          >
            <Sprout className="size-6" /> OpenJII
          </HomeLink>
        </div>
      </>
    );
  }
  return (
    <div className="bg-background fixed inset-0 flex flex-col items-center justify-center px-4 py-16">
      <div className="w-full max-w-md text-center">
        <div className="mb-8 flex justify-center">
          <div className="bg-primary/10 rounded-full p-6">
            <Clock className="text-primary h-16 w-16" />
          </div>
        </div>
        <h1 className="text-foreground mb-4 text-4xl font-bold">We&apos;ll be back soon</h1>
        <p className="text-muted-foreground mb-12 text-lg leading-relaxed">
          We&apos;re currently performing maintenance. Please check back in a little while.
        </p>
        <HomeLink
          href="/"
          className="text-primary hover:text-primary/80 inline-flex items-center gap-2 text-xl font-bold transition-colors"
        >
          <Sprout className="h-6 w-6" />
          OpenJII
        </HomeLink>
      </div>
    </div>
  );
}
