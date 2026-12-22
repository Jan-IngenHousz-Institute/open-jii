import { useDisconnectedApps } from "~/hooks/auth/useDisconnectedApps/useDisconnectedApps";
import { connectedAppName } from "~/util/connected-app-name";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";

import { ConnectedAppActivity } from "./connected-app-activity";

export function DisconnectedApps() {
  const { t } = useTranslation(["account", "notifications"]);
  const history = useDisconnectedApps();
  if (!history || history.isPending) return null;
  if (history.isError || !history.data)
    return (
      <p role="alert">
        {t("connectedApps.activityError")}{" "}
        <Button variant="outline" size="sm" onClick={() => void history.refetch()}>
          {t("passkeys.retry")}
        </Button>
      </p>
    );
  if (!history.data.length) return null;
  return (
    <section className="mt-4 space-y-2">
      <h3 className="text-sm font-medium">{t("connectedApps.disconnected")}</h3>
      <ul className="divide-y rounded-lg border">
        {history.data.map(({ clientId, clientName }) => (
          <li key={clientId} className="wrap-anywhere px-4 py-3">
            <bdi>{connectedAppName(clientName, t("notifications:unnamedApp"))}</bdi>
            <ConnectedAppActivity clientId={clientId} />
          </li>
        ))}
      </ul>
    </section>
  );
}
