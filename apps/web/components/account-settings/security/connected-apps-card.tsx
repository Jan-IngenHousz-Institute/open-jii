"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleAlert, Loader2, Plug } from "lucide-react";
import { useState } from "react";
import { SettingsCard } from "~/components/shared/settings-card";
import { unwrapAuthResult } from "~/hooks/organization/auth-organization-result";
import { useLocale } from "~/hooks/useLocale";
import { getOAuthPermissionKeys } from "~/lib/oauth-consent";
import { formatShortDate } from "~/util/date";

import { authClient, useSession } from "@repo/auth/client";
import { useTranslation } from "@repo/i18n";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@repo/ui/components/alert-dialog";
import { Button } from "@repo/ui/components/button";
import { Skeleton } from "@repo/ui/components/skeleton";

import { runMutationWithToast } from "../passkeys/run-mutation-with-toast";

async function loadAppName(clientId: string) {
  try {
    const response = await authClient.oauth2.publicClient({ query: { client_id: clientId } });
    const name = response.data?.client_name?.trim();
    return name === "" ? undefined : name;
  } catch {
    return undefined;
  }
}

async function listConnectedApps() {
  const approvals = unwrapAuthResult(await authClient.oauth2.getConsents()) ?? [];
  return Promise.all(
    approvals.map(async ({ id, clientId, scopes, createdAt }) => ({
      id,
      scopes,
      createdAt,
      name: await loadAppName(clientId),
    })),
  );
}

const connectedAppsKey = (userId?: string) => ["auth", "connected-apps", userId] as const;

function DisconnectAppDialog({ id, name, userId }: { id: string; name: string; userId?: string }) {
  const { t } = useTranslation("account");
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const disconnect = useMutation({
    mutationFn: () =>
      runMutationWithToast(async () => {
        const response = await authClient.oauth2.deleteConsent({ id });
        if (response.error?.status !== 404) unwrapAuthResult(response);
        const queryKey = connectedAppsKey(userId);
        await queryClient.cancelQueries({ queryKey });
        queryClient.setQueryData<Awaited<ReturnType<typeof listConnectedApps>>>(queryKey, (apps) =>
          apps?.filter((app) => app.id !== id),
        );
        setOpen(false);
      }, t("connectedApps.disconnectError")),
  });

  return (
    <AlertDialog open={open} onOpenChange={disconnect.isPending ? undefined : setOpen}>
      <AlertDialogTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="text-destructive"
          aria-label={t("connectedApps.disconnectNamed", { name })}
        >
          {t("connectedApps.disconnect")}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent className="wrap-anywhere">
        <AlertDialogHeader>
          <AlertDialogTitle>{t("connectedApps.disconnectTitle")}</AlertDialogTitle>
          <AlertDialogDescription>
            {t("connectedApps.disconnectConfirm", { name })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={disconnect.isPending}>
            {t("passkeys.cancel")}
          </AlertDialogCancel>
          <Button
            variant="destructive"
            onClick={() => disconnect.mutate()}
            disabled={disconnect.isPending}
          >
            {disconnect.isPending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {disconnect.isPending
              ? t("connectedApps.disconnecting")
              : t("connectedApps.disconnect")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function ConnectedAppsCard() {
  const { t } = useTranslation(["account", "common", "notifications"]);
  const locale = useLocale();
  const session = useSession();
  const userId = session.data?.user.id;
  const apps = useQuery({
    queryKey: connectedAppsKey(userId),
    queryFn: listConnectedApps,
    enabled: Boolean(userId),
  });

  return (
    <SettingsCard title={t("connectedApps.title")} data-testid="connected-apps-card">
      {session.isPending || apps.isLoading ? (
        <div className="space-y-2" role="status">
          <span className="sr-only">{t("connectedApps.loading")}</span>
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      ) : !userId || (apps.isError && !apps.data) ? (
        <div className="text-muted-foreground flex flex-col items-center gap-3 py-8 text-sm">
          <CircleAlert className="text-destructive size-8" aria-hidden />
          <p role="alert">{t("connectedApps.loadError")}</p>
          <Button
            variant="outline"
            size="sm"
            disabled={apps.isFetching}
            onClick={() => void (userId ? apps.refetch() : session.refetch())}
          >
            {t("passkeys.retry")}
          </Button>
        </div>
      ) : !apps.data?.length ? (
        <div className="text-muted-foreground flex flex-col items-center gap-2 py-8 text-sm">
          <Plug className="size-8 opacity-50" aria-hidden />
          <p>{t("connectedApps.empty")}</p>
        </div>
      ) : (
        <ul role="list" className="divide-y rounded-lg border">
          {apps.data.map((app) => {
            const name = app.name ?? t("notifications:unnamedApp");
            const permissionKeys = getOAuthPermissionKeys(app.scopes);
            return (
              <li
                key={app.id}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-2 px-3 py-3.5 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:gap-x-4 sm:px-4"
              >
                <div className="bg-muted text-muted-foreground row-span-2 hidden size-10 items-center justify-center rounded-lg sm:flex">
                  <Plug className="size-5" aria-hidden />
                </div>
                <div className="wrap-anywhere">
                  <p className="text-sm font-medium">{name}</p>
                  <p className="text-muted-foreground mt-0.5 text-xs">
                    {t("connectedApps.connectedOn", {
                      date: formatShortDate(app.createdAt, locale),
                    })}
                  </p>
                </div>
                <div>
                  <DisconnectAppDialog id={app.id} name={name} userId={userId} />
                </div>
                <div className="col-span-2 sm:col-span-1">
                  {permissionKeys.length ? (
                    <ul className="text-muted-foreground list-disc space-y-0.5 pl-4 text-sm">
                      {permissionKeys.map((key) => (
                        <li key={key}>{t(`common:${key}`)}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-muted-foreground text-sm">
                      {t("connectedApps.permissionsUnavailable")}
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </SettingsCard>
  );
}
