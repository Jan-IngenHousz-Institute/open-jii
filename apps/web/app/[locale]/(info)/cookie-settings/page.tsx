"use client";

import { QuietOpening } from "@/components/public-site/quiet-opening";
import { SettingsCard } from "@/components/shared/settings-card";
import { useSyncExternalStore } from "react";
import { usePostHog } from "~/providers/posthog-context";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { toast } from "@repo/ui/hooks/use-toast";
import { cva } from "@repo/ui/lib/utils";

import type { ConsentStatus } from "../../../../lib/cookie-consent";
import {
  getConsentStatus,
  setAnalyticsConsent,
  subscribeToConsentStatus,
} from "../../../../lib/cookie-consent";
import { usePublicInfo } from "../public-info";

const statusVariants = cva("", {
  variants: {
    status: {
      accepted: "text-primary",
      rejected: "text-destructive",
      pending: "text-status-stale-foreground",
    },
  },
  defaultVariants: {
    status: "pending",
  },
});

/**
 * Cookie settings page component
 * Allows users to manage their cookie preferences at any time
 */
export default function CookieSettingsPage() {
  const posthog = usePostHog();
  const { t } = useTranslation();
  const launched = usePublicInfo();
  const consentGiven = useSyncExternalStore<ConsentStatus>(
    subscribeToConsentStatus,
    getConsentStatus,
    () => "pending",
  );

  const isAccepted = consentGiven === "accepted";

  const handleToggleAnalytics = () => {
    if (isAccepted) {
      setAnalyticsConsent(posthog, "rejected");
      toast({ description: t("cookieSettings.analyticsDisabledToast") });
    } else {
      setAnalyticsConsent(posthog, "accepted");
      toast({ description: t("cookieSettings.analyticsEnabledToast") });
    }
  };

  const status =
    consentGiven === "accepted"
      ? t("cookieSettings.statusEnabled")
      : consentGiven === "rejected"
        ? t("cookieSettings.statusDisabled")
        : t("cookieSettings.statusNotSet");
  const toggleLabel = isAccepted
    ? t("cookieSettings.disableAnalytics")
    : t("cookieSettings.enableAnalytics");
  const essentialDetails = (
    <>
      <p className="text-sm">
        <strong>{t("cookieSettings.essentialPurpose")}</strong>{" "}
        {t("cookieSettings.essentialPurposeText")}
      </p>
      <p className="text-sm">
        <strong>{t("cookieSettings.essentialExamples")}</strong>{" "}
        {t("cookieSettings.essentialExamplesText")}
      </p>
      <p className="text-sm">
        <strong>{t("cookieSettings.essentialFeatureChecks")}</strong>{" "}
        {t("cookieSettings.essentialFeatureChecksText")}
      </p>
    </>
  );
  const analyticsDetails = (
    <>
      <p className="text-sm">
        <strong>{t("cookieSettings.analyticsPurposeLabel")}</strong>{" "}
        {t("cookieSettings.analyticsPurposeText")}
      </p>
      <p className="text-sm">
        <strong>{t("cookieSettings.analyticsProviderLabel")}</strong>{" "}
        {t("cookieSettings.analyticsProviderText")}
      </p>
      <p className="text-sm">
        <strong>{t("cookieSettings.analyticsDataLabel")}</strong>{" "}
        {t("cookieSettings.analyticsDataText")}
      </p>
    </>
  );

  if (launched) {
    return (
      <>
        <QuietOpening title={t("cookieSettings.title")}>
          <p>{t("cookieSettings.intro")}</p>
        </QuietOpening>
        <div className="public-wrap pb-[calc(var(--public-band)*0.75)] [&_p]:text-[1.125rem] [&_strong]:font-semibold">
          <section className="grid gap-6 py-10 md:grid-cols-[2fr_3fr] md:py-14">
            <div>
              <h2>{t("cookieSettings.analyticsTitle")}</h2>
              <p className="mt-4 [@media(scripting:none)]:hidden" role="status">
                {t("cookieSettings.currentStatus")} <strong>{status}</strong>
              </p>
              <Button
                className="bg-brand-accent text-brand-chrome border-brand-chrome hover:bg-brand-accent focus-visible:outline-ring focus-visible:outline-solid focus-visible:outline-3 focus-visible:outline-offset-3 mt-4 h-auto min-h-12 whitespace-normal rounded-lg border-[1.5px] px-5 pb-2 pt-2.5 text-lg font-semibold hover:underline [@media(scripting:none)]:hidden"
                onClick={handleToggleAnalytics}
              >
                {toggleLabel}
              </Button>
            </div>
            <div className="space-y-3">
              <p className="mb-5">{t("cookieSettings.analyticsDescription")}</p>
              {analyticsDetails}
            </div>
          </section>
          <section className="grid gap-6 py-10 md:grid-cols-[2fr_3fr] md:py-14">
            <div>
              <h2>{t("cookieSettings.essentialTitle")}</h2>
              <p className="mt-4 font-semibold">{t("cookieSettings.essentialStatus")}</p>
            </div>
            <div className="space-y-3">
              <p className="mb-5">{t("cookieSettings.essentialDescription")}</p>
              {essentialDetails}
            </div>
          </section>
        </div>
      </>
    );
  }

  return (
    <div className="from-primary/40 via-background to-background relative isolate min-h-screen overflow-hidden bg-gradient-to-br">
      {/* Background skew block */}
      <div
        aria-hidden="true"
        className="shadow-primary/10 ring-primary/20 bg-background absolute inset-y-0 right-1/2 -z-10 -mr-96 w-[200%] origin-top-right skew-x-[-30deg] shadow-xl ring-1 sm:-mr-80 lg:-mr-96"
      />

      <div className="mx-auto w-full max-w-4xl px-4 py-20">
        <h1 className="text-4xl font-bold tracking-tight sm:text-6xl lg:col-span-2 xl:col-auto">
          {t("cookieSettings.title")}
        </h1>

        <p className="text-muted-foreground mt-4">{t("cookieSettings.intro")}</p>

        <div className="mt-16 space-y-8">
          <SettingsCard
            title={t("cookieSettings.essentialTitle")}
            description={t("cookieSettings.essentialDescription")}
          >
            <div className="space-y-2">
              {essentialDetails}
              <div className="bg-muted mt-4 rounded-md p-3">
                <p className="text-sm font-medium">{t("cookieSettings.essentialStatus")}</p>
              </div>
            </div>
          </SettingsCard>

          <SettingsCard
            title={t("cookieSettings.analyticsTitle")}
            description={t("cookieSettings.analyticsDescription")}
          >
            <div className="space-y-4">
              <div className="space-y-2">{analyticsDetails}</div>

              <div className="bg-muted rounded-md p-3">
                <p className="text-sm font-medium">
                  {t("cookieSettings.currentStatus")}{" "}
                  <span className={statusVariants({ status: consentGiven })}>{status}</span>
                </p>
              </div>

              <div className="flex gap-2">
                <Button onClick={handleToggleAnalytics}>{toggleLabel}</Button>
              </div>
            </div>
          </SettingsCard>
        </div>
      </div>
    </div>
  );
}
