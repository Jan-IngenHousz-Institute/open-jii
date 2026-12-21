import { useLocale } from "~/hooks/useLocale";
import { connectedAppName } from "~/util/connected-app-name";
import { formatDateTime } from "~/util/date";

import type { AgentWrite } from "@repo/api/domains/agent-write/write.schema";
import { useTranslation } from "@repo/i18n";

export function ActivityRow({ entry }: { entry: AgentWrite }) {
  const { t } = useTranslation(["account", "notifications"]);
  const locale = useLocale();
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2">
      <div className="wrap-anywhere min-w-0">
        <p className="text-muted-foreground text-xs">
          {t("connectedApps.actor", {
            app: connectedAppName(entry.clientName, t("notifications:unnamedApp")),
          })}
        </p>
        <span className="font-medium">
          <bdi>{entry.operation}</bdi>
        </span>
        <p className={entry.outcome === "failed" ? "text-destructive" : "text-muted-foreground"}>
          {t(`connectedApps.outcomes.${entry.outcome}`)}
        </p>
      </div>
      <time className="text-muted-foreground text-xs" dateTime={entry.createdAt}>
        {formatDateTime(entry.createdAt, locale)}
      </time>
    </li>
  );
}
