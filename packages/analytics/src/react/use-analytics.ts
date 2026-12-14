import { useEffect, useState, useSyncExternalStore } from "react";

import type { AnalyticsClient } from "../browser/analytics-client.ts";

type Client = Pick<
  AnalyticsClient,
  "subscribe" | "consent" | "ready" | "choose" | "isFeatureEnabled" | "onFeatureFlags"
>;
const noop = () => () => undefined;
export function useAnalyticsConsent(client: Client | null) {
  const [settingsOpen, setOpen] = useState(false);
  const ready = useSyncExternalStore(
    client?.subscribe ?? noop,
    () => client?.ready ?? false,
    () => false,
  );
  const consent = useSyncExternalStore(
    client?.subscribe ?? noop,
    () => client?.consent ?? "pending",
    () => "pending" as const,
  );
  return {
    consent,
    ready,
    settingsOpen,
    openSettings: () => setOpen(true),
    closeSettings: () => setOpen(false),
    choose: (accepted: boolean) => {
      client?.choose(accepted);
      setOpen(false);
    },
  };
}

export function useFeatureFlag(client: Client | null, flag: string) {
  const [enabled, setEnabled] = useState<boolean | undefined>();
  useEffect(() => {
    const update = () => setEnabled(client?.isFeatureEnabled(flag));
    update();
    return client?.onFeatureFlags(update);
  }, [client, flag]);
  return enabled;
}
