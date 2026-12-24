"use client";

import { ErrorDisplay } from "@/components/error-display";
import { PageLoading } from "@/components/shared/page-loading";
import { notFound } from "next/navigation";

import { useTranslation } from "@repo/i18n";

interface EntityLayoutShellProps {
  isLoading: boolean;
  error: unknown;
  hasData: boolean;
  loadingMessage?: string;
  errorDescription?: string;
  children: React.ReactNode;
}

function isNotFound(error: unknown): boolean {
  const hasStatus = typeof error === "object" && error !== null && "status" in error;
  return hasStatus && (error.status === 404 || error.status === 400);
}

export function EntityLayoutShell({
  isLoading,
  error,
  hasData,
  loadingMessage,
  errorDescription,
  children,
}: EntityLayoutShellProps) {
  const { t } = useTranslation("common");

  if (isLoading) {
    return <PageLoading message={loadingMessage} />;
  }

  if (isNotFound(error)) {
    notFound();
  }

  // A read that fails later says nothing about the data on hand, and the page over it may be
  // measuring, writing to a device or holding unsaved edits.
  if (hasData) {
    return <>{children}</>;
  }

  if (error) {
    return (
      <div className="space-y-6">
        <div>
          <h3 className="text-lg font-medium">{t("errors.error")}</h3>
          <p className="text-muted-foreground text-sm">
            {errorDescription ?? t("errors.resourceNotFoundMessage")}
          </p>
        </div>
        <ErrorDisplay error={error} />
      </div>
    );
  }

  return null;
}
