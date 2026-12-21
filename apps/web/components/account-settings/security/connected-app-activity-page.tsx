import { useState } from "react";
import { useAgentWrites } from "~/hooks/auth/useAgentWrites/useAgentWrites";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";

import { ActivityRow } from "./connected-app-activity-row";

export function ActivityPage({ clientId }: { clientId: string }) {
  const { t } = useTranslation("account");
  const [page, setPage] = useState(1);
  const activity = useAgentWrites(clientId, page);
  if (activity.isPending) return <p role="status">{t("connectedApps.activityLoading")}</p>;
  if (activity.isError || !activity.data)
    return (
      <div role="alert">
        {t("connectedApps.activityError")}{" "}
        <Button size="sm" variant="outline" onClick={() => void activity.refetch()}>
          {t("passkeys.retry")}
        </Button>
      </div>
    );
  const { items, totalPages } = activity.data;
  return (
    <div>
      {items.length ? (
        <ol className="divide-y">
          {items.map((entry) => (
            <ActivityRow entry={entry} key={entry.id} />
          ))}
        </ol>
      ) : (
        <p className="text-muted-foreground py-2">{t("connectedApps.activityEmpty")}</p>
      )}
      {(page > 1 || totalPages > 1) && (
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={page === 1}
            onClick={() => setPage(page - 1)}
          >
            {t("connectedApps.newer")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={page >= totalPages}
            onClick={() => setPage(page + 1)}
          >
            {t("connectedApps.older")}
          </Button>
        </div>
      )}
    </div>
  );
}
