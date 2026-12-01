"use client";

import { SettingsCard } from "@/components/shared/settings-card";
import { AuthClientError, unwrapAuthResult } from "@/hooks/organization/auth-organization-result";
import { useLocale } from "@/hooks/useLocale";
import { formatShortDate } from "@/util/date";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleAlert, Loader2, Plug } from "lucide-react";
import { useState } from "react";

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
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { Skeleton } from "@repo/ui/components/skeleton";

import { runMutationWithToast } from "../passkeys/run-mutation-with-toast";

const permissionLabels = [
  ["openjii:read", "connectedApps.readPermission"],
  ["openjii:write", "connectedApps.writePermission"],
] as const;

async function listConnectedApps() {
  const consents = unwrapAuthResult(await authClient.oauth2.getConsents());
  return Promise.all(
    (consents ?? []).map(async (consent) => {
      const response = await authClient.oauth2.publicClient({
        query: { client_id: consent.clientId },
      });
      const client = response.error?.status === 404 ? null : unwrapAuthResult(response);
      return { ...consent, name: client?.client_name };
    }),
  );
}

function DisconnectDialog({
  id,
  name,
  userId,
}: {
  id: string;
  name: string;
  userId: string | undefined;
}) {
  const { t } = useTranslation("account");
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const disconnect = useMutation({
    mutationFn: async () => {
      try {
        unwrapAuthResult(await authClient.oauth2.deleteConsent({ id }));
      } catch (error) {
        if (!(error instanceof AuthClientError && error.status === 404)) throw error;
      }
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["auth", "connected-apps", userId] });
    },
  });

  const handleDisconnect = async () => {
    await runMutationWithToast(
      () => disconnect.mutateAsync(),
      t("connectedApps.disconnectError"),
      () => setOpen(false),
    );
  };

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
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
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("connectedApps.disconnectTitle")}</AlertDialogTitle>
          <AlertDialogDescription>
            {t("connectedApps.disconnectConfirm", { name })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("passkeys.cancel")}</AlertDialogCancel>
          <Button variant="destructive" onClick={handleDisconnect} disabled={disconnect.isPending}>
            {disconnect.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {t("connectedApps.disconnect")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function ConnectedAppsCard() {
  const { t } = useTranslation("account");
  const locale = useLocale();
  const session = useSession();
  const userId = session.data?.user.id;
  const {
    data: apps,
    isError,
    isFetching,
    isLoading,
    refetch,
  } = useQuery({
    queryKey: ["auth", "connected-apps", userId],
    queryFn: listConnectedApps,
    enabled: Boolean(userId),
  });

  return (
    <SettingsCard title={t("connectedApps.title")} data-testid="connected-apps-card">
      {session.isPending || isLoading ? (
        <div className="space-y-2">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      ) : isError || session.error ? (
        <div className="text-muted-foreground flex flex-col items-center gap-3 py-8 text-sm">
          <CircleAlert className="text-destructive h-8 w-8" />
          <p>{t("connectedApps.loadError")}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isFetching}
            onClick={() => void (session.error ? session.refetch() : refetch())}
          >
            {isFetching && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {t("passkeys.retry")}
          </Button>
        </div>
      ) : !apps?.length ? (
        <div className="text-muted-foreground flex flex-col items-center gap-2 py-8 text-sm">
          <Plug className="h-8 w-8 opacity-50" />
          {t("connectedApps.empty")}
        </div>
      ) : (
        <div className="divide-y rounded-lg border">
          {apps.map((app) => {
            const clientName = app.name?.trim();
            const name = clientName?.length ? clientName : t("connectedApps.unnamed");
            const permissions = permissionLabels.filter(([scope]) => app.scopes.includes(scope));
            return (
              <div key={app.id} className="px-4 py-3.5">
                <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-4 lg:grid-cols-[auto_minmax(0,1fr)_auto_auto]">
                  <div className="bg-muted text-muted-foreground flex h-10 w-10 shrink-0 items-center justify-center rounded-lg">
                    <Plug className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{name}</p>
                    <p className="text-muted-foreground mt-0.5 text-xs">
                      {t("connectedApps.connectedOn", {
                        date: formatShortDate(app.createdAt, locale),
                      })}
                    </p>
                  </div>
                  {permissions.length > 0 && (
                    <div className="col-span-2 col-start-2 row-start-2 mt-2.5 flex flex-wrap gap-1.5 lg:col-span-1 lg:col-start-3 lg:row-start-1 lg:mt-0 lg:justify-end">
                      {permissions.map(([scope, label]) => (
                        <Badge key={scope} variant="secondary" className="h-auto whitespace-normal">
                          {t(label)}
                        </Badge>
                      ))}
                    </div>
                  )}
                  <div className="col-start-3 row-start-1 lg:col-start-4">
                    <DisconnectDialog id={app.id} name={name} userId={userId} />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </SettingsCard>
  );
}
