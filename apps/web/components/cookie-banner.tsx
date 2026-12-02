"use client";

import { DepartureLink } from "@/components/navigation/list-departure/departure-link";
import { useIsHydrated } from "@/hooks/useIsHydrated";
import { useMemo, useState } from "react";
import { hasOAuthRequestInUrl } from "~/lib/oauth-request-url";
import { usePostHog } from "~/providers/posthog-context";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import { Switch } from "@repo/ui/components/switch";

import type { ConsentStatus } from "../lib/cookie-consent";
import { getConsentStatus, setAnalyticsConsent } from "../lib/cookie-consent";

export function CookieBanner() {
  const posthog = usePostHog();
  const isHydrated = useIsHydrated();
  const storedConsent = useMemo(() => (isHydrated ? getConsentStatus() : null), [isHydrated]);
  const [chosenConsent, setChosenConsent] = useState<ConsentStatus | null>(null);
  const consentGiven = chosenConsent ?? storedConsent;
  const [showManage, setShowManage] = useState(false);
  const [analyticsEnabled, setAnalyticsEnabled] = useState(false);
  const { t } = useTranslation();

  const handleAcceptCookies = () => {
    setAnalyticsConsent(posthog, "accepted");
    setChosenConsent("accepted");
  };

  const handleDeclineCookies = () => {
    setAnalyticsConsent(posthog, "rejected");
    setChosenConsent("rejected");
  };

  const handleSavePreferences = () => {
    const status = analyticsEnabled ? "accepted" : "rejected";
    setAnalyticsConsent(posthog, status);
    setChosenConsent(status);
    setShowManage(false);
  };

  if (consentGiven === null || consentGiven !== "pending") {
    return null;
  }

  const documentNavigation = hasOAuthRequestInUrl(new URL(window.location.href));
  const CookiePolicyLink = documentNavigation ? "a" : DepartureLink;
  return (
    <>
      <div className="bg-card border-border fixed inset-x-0 bottom-0 z-50 border-t shadow-[0_-8px_24px_rgba(0,0,0,0.1)]">
        <div className="mx-auto flex max-w-7xl flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-muted-foreground text-sm sm:pr-6">
            {t("cookieBanner.intro")}
            <CookiePolicyLink
              href="/cookie-policy"
              className="text-primary hover:underline"
              {...(documentNavigation ? {} : { prefetch: false })}
            >
              {t("cookieBanner.cookiePolicy")}
            </CookiePolicyLink>
          </p>

          <div className="flex shrink-0 flex-col gap-2 sm:flex-row sm:items-center">
            <Button variant="secondary" onClick={() => setShowManage(true)}>
              {t("cookieBanner.managePreferences")}
            </Button>
            <Button variant="secondary" onClick={handleDeclineCookies}>
              {t("cookieBanner.rejectAll")}
            </Button>
            <Button onClick={handleAcceptCookies}>{t("cookieBanner.acceptAll")}</Button>
          </div>
        </div>
      </div>

      <Dialog open={showManage} onOpenChange={setShowManage}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("cookieBanner.dialogTitle")}</DialogTitle>
            <DialogDescription>{t("cookieBanner.dialogDescription")}</DialogDescription>
          </DialogHeader>

          <DialogBody className="space-y-4">
            <div className="border-border flex items-center justify-between rounded-md border p-4">
              <div className="flex-1">
                <h4 className="text-foreground font-medium">{t("cookieBanner.essentialTitle")}</h4>
                <p className="text-muted-foreground mt-1 text-sm">
                  {t("cookieBanner.essentialDescription")}
                </p>
              </div>
              <div className="text-muted-foreground ml-4 text-sm font-medium">
                {t("cookieBanner.essentialAlways")}
              </div>
            </div>

            <div className="border-border flex items-center justify-between rounded-md border p-4">
              <div className="flex-1">
                <h4 className="text-foreground font-medium">{t("cookieBanner.analyticsTitle")}</h4>
                <p className="text-muted-foreground mt-1 text-sm">
                  {t("cookieBanner.analyticsDescription")}
                </p>
              </div>
              <Switch checked={analyticsEnabled} onCheckedChange={setAnalyticsEnabled} />
            </div>
          </DialogBody>

          <DialogFooter>
            <Button onClick={handleSavePreferences}>{t("cookieBanner.saveClose")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
