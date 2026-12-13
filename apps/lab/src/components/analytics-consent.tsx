import { useLocation } from "@tanstack/react-router";
import { createContext, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";

import { Button } from "@repo/ui/components/button";
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from "@repo/ui/components/dialog";

import type { AnalyticsConsent } from "../modules/analytics/core/models/analytics-consent.ts";
import { getAnalytics } from "../modules/analytics/presentation/analytics-client.ts";
import { LabDialogContent } from "./dialog-focus.tsx";

const ConsentContext = createContext<{ open: () => void } | null>(null);

export function AnalyticsProvider({
  children,
  projectKey,
}: {
  children?: ReactNode;
  projectKey: string;
}) {
  const [consent, setConsent] = useState<AnalyticsConsent>("pending");
  const [ready, setReady] = useState(false);
  const [settings, setSettings] = useState(false);
  const pathname = useLocation({ select: (location) => location.pathname });
  useEffect(() => {
    const client = getAnalytics();
    client?.setKey(projectKey);
    // oxlint-disable-next-line react/set-state-in-effect -- Consent stays hidden until the SDK subscription is connected. Test project-key changes before moving this.
    setReady(false);
    if (!client?.enabled) return;
    client.setPage(window.location.pathname);
    const unsubscribe = client.subscribe(() => setConsent(client.consent));
    const disconnect = client.connect();
    setConsent(client.consent);
    setReady(true);
    return () => {
      unsubscribe();
      disconnect();
    };
  }, [projectKey]);
  useEffect(() => {
    getAnalytics()?.setPage(pathname);
  }, [pathname]);
  function choose(accepted: boolean) {
    getAnalytics()?.choose(accepted);
    setSettings(false);
  }
  const explanation =
    "With your permission, PostHog records page visits, selected button clicks, equipment actions and browser errors. We leave out form values, search text, names and email addresses. Signed-in activity uses your internal user ID. Session recording is off.";
  const choices = (
    <div className="flex flex-wrap gap-3">
      <Button variant="outline" onClick={() => choose(false)}>
        {consent === "accepted" ? "Withdraw consent" : "Decline analytics"}
      </Button>
      <Button variant="outline" onClick={() => choose(true)}>
        Accept analytics
      </Button>
    </div>
  );
  return (
    <ConsentContext.Provider value={ready ? { open: () => setSettings(true) } : null}>
      {children}
      {ready && consent === "pending" && !settings && (
        <section
          aria-label="Analytics choice"
          className="fixed inset-x-0 bottom-0 z-50 border-t bg-background p-4 shadow-lg sm:p-6"
        >
          <div className="mx-auto flex max-w-5xl flex-col gap-4">
            <h2 className="font-semibold">Help us see where the register needs work</h2>
            <p className="text-sm text-muted-foreground">
              {explanation} You can change your choice in Cookie settings.
            </p>
            <div className="flex flex-wrap items-center justify-between gap-4">
              {choices}
              <a href="/legal/cookies" className="text-sm underline underline-offset-4">
                Read about cookies
              </a>
            </div>
          </div>
        </section>
      )}
      <Dialog open={settings} onOpenChange={setSettings}>
        <LabDialogContent>
          <DialogHeader>
            <DialogTitle>Cookie settings</DialogTitle>
            <DialogDescription>{explanation}</DialogDescription>
          </DialogHeader>
          <p className="text-sm">
            Necessary sign-in and preference storage stays on. Analytics is{" "}
            {consent === "accepted" ? "on" : "off"}. We remember your choice for 180 days.
          </p>
          {choices}
          <a href="/legal/cookies" className="text-sm underline underline-offset-4">
            Read about cookies
          </a>
        </LabDialogContent>
      </Dialog>
    </ConsentContext.Provider>
  );
}

export function CookieSettingsButton({ className }: { className?: string }) {
  const consent = useContext(ConsentContext);
  if (!consent) return null;
  return (
    <button
      type="button"
      className={className ?? "text-sm underline underline-offset-4"}
      onClick={consent.open}
    >
      Cookie settings
    </button>
  );
}

export function AnalyticsIdentity({ userId }: { userId: string }) {
  useEffect(() => {
    getAnalytics()?.setUser(userId);
    return () => getAnalytics()?.setUser(null);
  }, [userId]);
  return null;
}
