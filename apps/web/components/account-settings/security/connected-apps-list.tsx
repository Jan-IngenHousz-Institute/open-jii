import { CircleAlert, Plug } from "lucide-react";
import { useRef } from "react";
import type { RefObject } from "react";
import { useConnectedApps } from "~/hooks/auth/useConnectedApps/useConnectedApps";
import { useLocale } from "~/hooks/useLocale";
import { connectedAppName } from "~/util/connected-app-name";
import { formatShortDate } from "~/util/date";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { Skeleton } from "@repo/ui/components/skeleton";

import { ConnectedAppRow } from "./connected-app-row";

export function ConnectedAppsList({ heading }: { heading: RefObject<HTMLHeadingElement | null> }) {
  const { t } = useTranslation(["account", "notifications"]);
  const locale = useLocale();
  const apps = useConnectedApps();
  const triggers = useRef(new Map<string, HTMLButtonElement>());

  if (apps.isPending) {
    return (
      <div className="space-y-2" role="status">
        <span className="sr-only">{t("connectedApps.loading")}</span>
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-14 w-full" />
      </div>
    );
  }

  if (!apps.data) {
    return (
      <div className="text-muted-foreground flex flex-col items-center gap-3 py-8 text-sm">
        <CircleAlert className="text-destructive size-8" aria-hidden />
        <p role="alert">{t("connectedApps.loadError")}</p>
        <Button
          variant="outline"
          size="sm"
          disabled={apps.isFetching}
          onClick={() => void apps.refetch()}
        >
          {t("passkeys.retry")}
        </Button>
      </div>
    );
  }

  if (apps.data.length === 0) {
    return (
      <div className="text-muted-foreground flex flex-col items-center gap-2 py-8 text-sm">
        <Plug className="size-8 opacity-50" aria-hidden />
        <p>{t("connectedApps.empty")}</p>
      </div>
    );
  }

  const counts = new Map<string, number>();
  const entries = apps.data.map((app) => {
    const name = connectedAppName(app.name, t("notifications:unnamedApp"));
    const date = formatShortDate(app.createdAt, locale);
    const label = JSON.stringify([name, date]);
    counts.set(label, (counts.get(label) ?? 0) + 1);
    return { ...app, name, date, label };
  });

  function focusAfterRemoval(index: number) {
    const neighbor = entries.at(index + 1) ?? (index > 0 ? entries.at(index - 1) : undefined);
    const target = neighbor && triggers.current.get(neighbor.id);
    (target ?? heading.current)?.focus();
  }

  return (
    <ul role="list" className="divide-y rounded-lg border">
      {entries.map((app, index) => (
        <ConnectedAppRow
          key={app.id}
          app={app}
          name={
            counts.get(app.label) === 1
              ? app.name
              : `${app.name} (${connectedAppName(app.clientId, t("notifications:unnamedApp"))})`
          }
          setTrigger={(button) => {
            if (button) triggers.current.set(app.id, button);
            else triggers.current.delete(app.id);
          }}
          focusAfterRemoval={() => focusAfterRemoval(index)}
        />
      ))}
    </ul>
  );
}
