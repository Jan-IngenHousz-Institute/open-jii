"use client";

import { AlertCircle } from "lucide-react";
import Link from "next/link";
import { env } from "~/env";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";

interface ErrorContentProps {
  locale: string;
  error?: string;
  errorDescription?: string;
}

export function ErrorContent({ locale, error, errorDescription }: ErrorContentProps) {
  const { t } = useTranslation();

  return (
    <div className="flex w-full flex-col rounded-2xl bg-card p-5 text-card-foreground shadow-2xl sm:p-6 md:p-10">
      {/* Spacer to center content vertically */}
      <div className="flex-1" />

      <div className="flex flex-col items-center">
        {/* Error Icon */}
        <div className="mb-6 flex items-center justify-center">
          <div className="rounded-full bg-destructive/10 p-4">
            <AlertCircle className="h-12 w-12 text-destructive" />
          </div>
        </div>

        {/* Title */}
        <h1 className="mb-3 text-center text-3xl font-bold">{t("auth.errorTitle")}</h1>

        {/* Description */}
        <p className="mb-8 text-center text-sm text-muted-foreground">
          {errorDescription ?? t("auth.errorDescription")}
        </p>

        {/* Error Code (if available) */}
        {error && (
          <p className="mb-6 text-center font-mono text-xs text-muted-foreground">Error: {error}</p>
        )}

        {/* Action Buttons */}
        <div className="w-full space-y-3">
          <Button asChild className="w-full" size="lg">
            <Link href={`/${locale}/login`}>{t("auth.errorTryAgain")}</Link>
          </Button>

          <Button asChild variant="outline" className="w-full" size="lg">
            <Link href={`/${locale}`}>{t("auth.errorGoHome")}</Link>
          </Button>
        </div>

        {/* Support Message */}
        <p className="mt-6 text-center text-xs text-accent-foreground">{t("auth.errorSupport")}</p>
        <a
          href={env.NEXT_PUBLIC_STATUS_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-2 text-center text-xs text-primary underline"
        >
          {t("auth.errorStatus")}
        </a>
      </div>

      {/* Spacer to center content vertically */}
      <div className="flex-1" />
    </div>
  );
}
