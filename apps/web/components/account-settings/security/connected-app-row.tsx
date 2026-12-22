import { Plug } from "lucide-react";
import type { RefCallback } from "react";
import type { ConnectedApp } from "~/hooks/auth/useConnectedApps/useConnectedApps";
import { getOAuthPermissionKeys } from "~/lib/oauth-consent";

import { useTranslation } from "@repo/i18n";
import { MCP_SCOPES } from "@repo/mcp/tool-registry";
import { Badge } from "@repo/ui/components/badge";

import { ConnectedAppActivity } from "./connected-app-activity";
import { DisconnectAppDialog } from "./disconnect-app-dialog";

export function ConnectedAppRow({
  app,
  name,
  setTrigger,
  focusAfterRemoval,
}: {
  app: ConnectedApp & { date: string };
  name: string;
  setTrigger: RefCallback<HTMLButtonElement>;
  focusAfterRemoval: () => void;
}) {
  const { t } = useTranslation(["account", "common"]);
  const writable = app.scopes.includes(MCP_SCOPES.write);
  const permissionKeys = getOAuthPermissionKeys(app.scopes);
  return (
    <li className="grid grid-cols-1 items-start gap-y-3 px-3 py-3.5 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:gap-x-4 sm:gap-y-2 sm:px-4">
      <div className="bg-muted text-muted-foreground row-span-2 hidden size-10 items-center justify-center rounded-lg sm:flex">
        <Plug className="size-5" aria-hidden />
      </div>
      <div className="wrap-anywhere">
        <div className="flex flex-wrap items-center gap-2">
          <bdi className="text-sm font-semibold">{name}</bdi>
          {app.writesEnabled && (
            <Badge variant={writable ? "secondary" : "outline"}>
              {t(writable ? "connectedApps.writable" : "connectedApps.noWrites")}
            </Badge>
          )}
        </div>
        <p className="text-muted-foreground mt-0.5 text-xs">
          {t("connectedApps.connectedOn", { date: app.date })}
        </p>
      </div>
      <div className="sm:col-start-2">
        {permissionKeys.length ? (
          <ul className="text-muted-foreground list-disc space-y-0.5 pl-4 text-sm">
            {permissionKeys.map((key) => (
              <li key={key}>{t(`common:${key}`)}</li>
            ))}
          </ul>
        ) : app.scopes.length === 1 && app.scopes.includes("openid") ? (
          <p className="text-muted-foreground text-sm">{t("common:auth.consent.signIn")}</p>
        ) : (
          <p className="text-muted-foreground text-sm">
            {t("connectedApps.permissionsUnavailable")}
          </p>
        )}
        <ConnectedAppActivity clientId={app.clientId} />
      </div>
      <div className="sm:col-start-3 sm:row-start-1 sm:max-w-48">
        <DisconnectAppDialog
          id={app.id}
          name={name}
          date={app.date}
          setTrigger={setTrigger}
          focusAfterRemoval={focusAfterRemoval}
        />
      </div>
    </li>
  );
}
