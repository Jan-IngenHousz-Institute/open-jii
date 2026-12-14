import { useRouterState } from "@tanstack/react-router";
import { createContext, useContext, useEffect, useMemo } from "react";
import type { ReactNode } from "react";

import type { Environment } from "@repo/analytics/browser/consent";
import { useAnalyticsConsent } from "@repo/analytics/react";
import { Button } from "@repo/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";

import { createLabClient, connectLab } from "../modules/analytics/presentation/analytics-client.ts";
import { getAnalyticsIdentity } from "../modules/analytics/presentation/analytics.functions.ts";

const ConsentContext = createContext<{
  open: () => void;
  client: ReturnType<typeof createLabClient>;
  accepted: boolean;
} | null>(null);

export function AnalyticsProvider({
  children,
  projectKey,
  environment = "local",
}: {
  children?: ReactNode;
  projectKey: string;
  environment?: Environment;
}) {
  const client = useMemo(() => createLabClient(projectKey, environment), [projectKey, environment]);
  const { ready, consent, choose, settingsOpen, openSettings, closeSettings } =
    useAnalyticsConsent(client);
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  useEffect(() => connectLab(client), [client]);
  useEffect(() => client.pageChanged(), [client, pathname]);
  const explanation =
    "With your permission, PostHog records page visits, clicks, Lab actions, errors and sessions. Lab masks page text and inputs in recordings. The openJII website has its own recording settings. We link signed-in activity to your account ID and email. Without permission, we send cookieless events that PostHog discards. Your choice applies to both sites.";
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
    <ConsentContext.Provider
      value={ready ? { open: openSettings, client, accepted: consent === "accepted" } : null}
    >
      {children}
      {ready && consent === "pending" && !settingsOpen && (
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
      <Dialog
        open={settingsOpen}
        onOpenChange={(open) => (open ? openSettings() : closeSettings())}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cookie settings</DialogTitle>
            <DialogDescription>{explanation}</DialogDescription>
          </DialogHeader>
          <p className="text-sm">
            Necessary sign-in and preference storage stays on. Analytics is{" "}
            {consent === "accepted" ? "on" : "off"}. We remember your choice for 365 days.
          </p>
          {choices}
          <a href="/legal/cookies" className="text-sm underline underline-offset-4">
            Read about cookies
          </a>
        </DialogContent>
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
  const context = useContext(ConsentContext);
  const client = context?.client;
  const accepted = context?.accepted;
  useEffect(() => {
    if (!client || !accepted) return;
    let current = true;
    void getAnalyticsIdentity()
      .then((user) => {
        if (current) client.setUser(user);
      })
      .catch(() => undefined);
    return () => {
      current = false;
      client.setUser(null);
    };
  }, [client, accepted, userId]);
  return null;
}
