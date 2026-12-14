"use client";

import { useId, useRef } from "react";
import { SettingsCard } from "~/components/shared/settings-card";

import { useTranslation } from "@repo/i18n";

import { DisconnectedApps } from "./connected-app-activity";
import { ConnectedAppsList } from "./connected-apps-list";

export function ConnectedAppsCard() {
  const { t } = useTranslation("account");
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);

  return (
    <SettingsCard
      role="region"
      aria-labelledby={headingId}
      title={
        <h2 id={headingId} ref={heading} tabIndex={-1}>
          {t("connectedApps.title")}
        </h2>
      }
      data-testid="connected-apps-card"
    >
      <ConnectedAppsList heading={heading} />
      <DisconnectedApps />
    </SettingsCard>
  );
}
