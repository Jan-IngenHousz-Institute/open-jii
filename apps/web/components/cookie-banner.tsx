"use client";

import { DepartureLink } from "@/components/navigation/list-departure/departure-link";
import { useState } from "react";
import { isOAuthRequestDocument } from "~/lib/oauth-request-url";
import { usePostHog } from "~/providers/posthog-context";

import { useAnalyticsConsent } from "@repo/analytics/react";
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

export function CookieBanner() {
  const { consent, ready, choose, settingsOpen, openSettings, closeSettings } =
    useAnalyticsConsent(usePostHog());
  const [analyticsEnabled, setAnalyticsEnabled] = useState(false);
  const { t } = useTranslation();

  if (!ready || consent !== "pending" || isOAuthRequestDocument()) return null;

  return (
    <>
      <div className="fixed inset-x-0 bottom-0 z-50 border-t border-border bg-card shadow-[0_-8px_24px_rgba(0,0,0,0.1)]">
        <div className="mx-auto flex max-w-7xl flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-muted-foreground sm:pr-6">
            {t("cookieBanner.intro")}
            <DepartureLink
              href="/cookie-policy"
              className="text-primary hover:underline"
              prefetch={false}
            >
              {t("cookieBanner.cookiePolicy")}
            </DepartureLink>
          </p>

          <div className="flex shrink-0 flex-col gap-2 sm:flex-row sm:items-center">
            <Button variant="secondary" onClick={openSettings}>
              {t("cookieBanner.managePreferences")}
            </Button>
            <Button variant="secondary" onClick={() => choose(false)}>
              {t("cookieBanner.rejectAll")}
            </Button>
            <Button onClick={() => choose(true)}>{t("cookieBanner.acceptAll")}</Button>
          </div>
        </div>
      </div>

      <Dialog
        open={settingsOpen}
        onOpenChange={(open) => (open ? openSettings() : closeSettings())}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("cookieBanner.dialogTitle")}</DialogTitle>
            <DialogDescription>{t("cookieBanner.dialogDescription")}</DialogDescription>
          </DialogHeader>

          <DialogBody className="space-y-4">
            <div className="flex items-center justify-between rounded-md border border-border p-4">
              <div className="flex-1">
                <h4 className="font-medium text-foreground">{t("cookieBanner.essentialTitle")}</h4>
                <p className="mt-1 text-sm text-muted-foreground">
                  {t("cookieBanner.essentialDescription")}
                </p>
              </div>
              <div className="ml-4 text-sm font-medium text-muted-foreground">
                {t("cookieBanner.essentialAlways")}
              </div>
            </div>

            <div className="flex items-center justify-between rounded-md border border-border p-4">
              <div className="flex-1">
                <h4 className="font-medium text-foreground">{t("cookieBanner.analyticsTitle")}</h4>
                <p className="mt-1 text-sm text-muted-foreground">
                  {t("cookieBanner.analyticsDescription")}
                </p>
              </div>
              <Switch checked={analyticsEnabled} onCheckedChange={setAnalyticsEnabled} />
            </div>
          </DialogBody>

          <DialogFooter>
            <Button onClick={() => choose(analyticsEnabled)}>{t("cookieBanner.saveClose")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
