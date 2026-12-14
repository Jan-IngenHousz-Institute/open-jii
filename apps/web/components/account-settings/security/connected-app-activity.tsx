import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { usePrincipal } from "~/components/auth/principal-context";
import { withPrincipal } from "~/hooks/principal-query-key";
import { useLocale } from "~/hooks/useLocale";
import { orpc, orpcClient } from "~/lib/orpc";
import { formatDateTime } from "~/util/date";

import type { AgentWrite } from "@repo/api/domains/agent-change/write.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";

const routes: Partial<Record<AgentWrite["targetKind"], string>> = {
  workbook: "workbooks",
  protocol: "protocols",
  macro: "macros",
  experiment: "experiments",
};

function ActivityRow({ entry }: { entry: AgentWrite }) {
  const { t } = useTranslation("account");
  const locale = useLocale();
  const route = routes[entry.targetKind];
  const name = entry.targetName?.replace(/\p{Bidi_Control}/gu, "").trim();
  const unavailable = t("connectedApps.unavailable");
  const target = name?.length
    ? name
    : t(`connectedApps.targets.${entry.targetKind}`, { defaultValue: unavailable });
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2">
      <div className="wrap-anywhere min-w-0">
        <span className="font-medium">
          {t(`connectedApps.operations.${entry.operation}`, {
            defaultValue: t("connectedApps.changed"),
          })}
        </span>{" "}
        {route && entry.targetId ? (
          <Link
            className="text-primary underline underline-offset-2"
            href={`/${locale}/platform/${route}/${entry.targetId}`}
          >
            <bdi>{target}</bdi>
          </Link>
        ) : (
          <bdi>{entry.targetId ? target : unavailable}</bdi>
        )}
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

function ActivityPage({ clientId }: { clientId: string }) {
  const { userId } = usePrincipal();
  const { t } = useTranslation("account");
  const [page, setPage] = useState(1);
  const input = { clientId, page, pageSize: 5 };
  const activity = useQuery({
    queryKey: withPrincipal(orpc.agentChanges.listAgentWrites.queryKey({ input }), userId),
    enabled: !!userId,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const result = await orpcClient.agentChanges.listAgentWrites(input, { signal });
      if (result.items.some((entry) => entry.userId !== userId || entry.clientId !== clientId))
        return null;
      return result;
    },
  });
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

export function DisconnectedApps() {
  const { userId } = usePrincipal();
  const { t } = useTranslation("account");
  const history = useQuery({
    queryKey: withPrincipal(orpc.agentChanges.listDisconnectedApps.queryKey({ input: {} }), userId),
    enabled: !!userId,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const clients = await orpcClient.agentChanges.listDisconnectedApps({}, { signal });
      return clients.every((client) => client.userId === userId) ? clients : null;
    },
  });
  if (!userId || history.isPending) return null;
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
            <bdi>{clientName.replace(/\p{Bidi_Control}/gu, "").trim()}</bdi>
            <ConnectedAppActivity clientId={clientId} />
          </li>
        ))}
      </ul>
    </section>
  );
}
