"use client";

import { DepartureLink } from "@/components/navigation/list-departure/departure-link";
import { useState, useSyncExternalStore } from "react";
import { isOAuthRequestDocument } from "~/lib/oauth-request-url";
import { usePostHog } from "~/providers/posthog-context";

import { useTranslation } from "@repo/i18n";
import type common from "@repo/i18n/locales/en-US/common.json";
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

import {
  getConsentStatus,
  setAnalyticsConsent,
  subscribeToConsentStatus,
} from "../lib/cookie-consent";
import "./cookie-banner.css";

type BannerCopy = typeof common.cookieBanner;

export function CookieBanner({ fallback }: { fallback?: BannerCopy }) {
  const posthog = usePostHog();
  const consentGiven = useSyncExternalStore(subscribeToConsentStatus, getConsentStatus, () => null);
  const [showManage, setShowManage] = useState(false);
  const [analyticsEnabled, setAnalyticsEnabled] = useState(false);
  const { t, ready } = useTranslation();
  // The root 404 can render without a locale provider.
  const label = (key: keyof BannerCopy) =>
    !ready && fallback
      ? fallback[key]
      : t(`cookieBanner.${key}`, { defaultValue: fallback?.[key] });

  const [dismissed, setDismissed] = useState(false);

  const choose = (choice: "accepted" | "rejected") => {
    setAnalyticsConsent(posthog, choice);
    // A blocked cookie can dismiss this banner, but cannot grant consent on a later visit.
    setDismissed(getConsentStatus() === "pending");
    setShowManage(false);
  };

  if (dismissed || consentGiven !== "pending" || isOAuthRequestDocument()) {
    return null;
  }

  return (
    <>
      <div className="public-cookie bg-card border-border fixed inset-x-0 bottom-0 z-50 border-t shadow-[0_-8px_24px_rgba(0,0,0,0.1)]">
        <div className="cookie-bar mx-auto flex max-w-7xl flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-muted-foreground text-sm sm:pr-6">
            {label("intro")}
            <DepartureLink
              href="/cookie-policy"
              className="text-primary hover:underline"
              prefetch={false}
            >
              {label("cookiePolicy")}
            </DepartureLink>
          </p>

          <div className="cookie-options flex shrink-0 flex-col gap-2 sm:flex-row sm:items-center">
            <Button
              className="cookie-manage"
              variant="secondary"
              onClick={() => setShowManage(true)}
            >
              {label("managePreferences")}
            </Button>
            <Button
              className="cookie-choice"
              variant="secondary"
              onClick={() => choose("rejected")}
            >
              {label("rejectAll")}
            </Button>
            <Button className="cookie-choice" onClick={() => choose("accepted")}>
              {label("acceptAll")}
            </Button>
          </div>
        </div>
      </div>

      <Dialog open={showManage} onOpenChange={setShowManage}>
        <DialogContent
          className="public-cookie motion-reduce:animate-none"
          overlayClassName="motion-reduce:animate-none"
        >
          <DialogHeader>
            <DialogTitle>{label("dialogTitle")}</DialogTitle>
            <DialogDescription>{label("dialogDescription")}</DialogDescription>
          </DialogHeader>

          <DialogBody className="space-y-4">
            <div className="cookie-essential border-border flex items-center justify-between rounded-md border p-4">
              <div className="flex-1">
                <h4 className="text-foreground font-medium">{label("essentialTitle")}</h4>
                <p className="text-muted-foreground mt-1 text-sm">
                  {label("essentialDescription")}
                </p>
              </div>
              <div className="text-muted-foreground ml-4 text-sm font-medium">
                {label("essentialAlways")}
              </div>
            </div>

            <div className="border-border flex items-center justify-between rounded-md border p-4">
              <div className="flex-1">
                <h4 className="text-foreground font-medium">{label("analyticsTitle")}</h4>
                <p className="text-muted-foreground mt-1 text-sm">
                  {label("analyticsDescription")}
                </p>
              </div>
              <Switch
                aria-label={label("analyticsTitle")}
                checked={analyticsEnabled}
                onCheckedChange={setAnalyticsEnabled}
              />
            </div>
          </DialogBody>

          <DialogFooter>
            <Button
              className="cookie-save"
              onClick={() => choose(analyticsEnabled ? "accepted" : "rejected")}
            >
              {label("saveClose")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
