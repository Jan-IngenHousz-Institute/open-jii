import { useState } from "react";

import { useTranslation } from "@repo/i18n";

import { ActivityPage } from "./connected-app-activity-page";

export function ConnectedAppActivity({ clientId }: { clientId: string }) {
  const { t } = useTranslation("account");
  const [open, setOpen] = useState(false);
  return (
    <details className="mt-2 text-sm" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="text-primary cursor-pointer font-medium">
        {t("connectedApps.activity")}
      </summary>
      {open && <ActivityPage clientId={clientId} />}
    </details>
  );
}
