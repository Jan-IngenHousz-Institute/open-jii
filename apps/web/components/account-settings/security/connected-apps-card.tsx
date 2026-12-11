"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleAlert, Loader2, Plug } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { RefCallback } from "react";
import { SettingsCard } from "~/components/shared/settings-card";
import { clearConnectedAppsCache, connectedAppsOptions } from "~/hooks/auth/connected-apps-query";
import { useLocale } from "~/hooks/useLocale";
import { getOAuthPermissionKeys } from "~/lib/oauth-consent";
import { formatShortDate } from "~/util/date";

import { authClient, useSession } from "@repo/auth/client";
import { useTranslation } from "@repo/i18n";
import { Trans } from "@repo/i18n/client";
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
import { toast } from "@repo/ui/hooks/use-toast";

async function requestDisconnect(id: string) {
  try {
    const { error } = await authClient.oauth2.deleteConsent({ id });
    return (
      !error ||
      (error.status === 404 &&
        "error" in error &&
        error.error === "not_found" &&
        "error_description" in error &&
        error.error_description === "no consent")
    );
  } catch {
    return false;
  }
}

function DisconnectAppDialog({
  name,
  date,
  pending,
  onDisconnect,
  setTrigger,
  focusAfterRemoval,
}: {
  name: string;
  date: string;
  pending: boolean;
  onDisconnect: () => Promise<boolean>;
  setTrigger: RefCallback<HTMLButtonElement>;
  focusAfterRemoval: () => void;
}) {
  const { t } = useTranslation("account");
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const pendingInRow = pending && !open;
  const label = t("connectedApps.disconnectNamed", {
    name: `\u2068${name.replace(/\p{Bidi_Control}/gu, "")}\u2069`,
    date,
  });

  async function disconnect() {
    if (await onDisconnect()) setOpen(false);
  }

  return (
    <AlertDialog open={open} onOpenChange={pending ? undefined : setOpen}>
      <AlertDialogTrigger asChild>
        <Button
          ref={(button) => {
            trigger.current = button;
            setTrigger(button);
          }}
          variant="ghost"
          size="sm"
          className="text-destructive"
          aria-label={pendingInRow ? undefined : label}
          disabled={pendingInRow}
        >
          {pendingInRow ? t("connectedApps.disconnecting") : t("connectedApps.disconnect")}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent
        className="wrap-anywhere"
        onCloseAutoFocus={(event) => {
          if (!trigger.current?.isConnected) {
            event.preventDefault();
            focusAfterRemoval();
          }
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{t("connectedApps.disconnectTitle")}</AlertDialogTitle>
          <AlertDialogDescription>
            <Trans
              t={t}
              i18nKey="connectedApps.disconnectConfirm"
              values={{ date }}
              components={{ app: <bdi>{name}</bdi> }}
            />
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>{t("passkeys.cancel")}</AlertDialogCancel>
          <Button variant="destructive" onClick={() => void disconnect()} disabled={pending}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {pending ? t("connectedApps.disconnecting") : t("connectedApps.disconnect")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function ConnectedAppsCard() {
  const session = useSession();
  const userId = session.error ? undefined : session.data?.user.id;
  const queryClient = useQueryClient();
  useEffect(() => {
    clearConnectedAppsCache(queryClient, userId);
  }, [queryClient, userId]);

  return (
    <ConnectedAppsAccountCard
      key={userId}
      userId={userId}
      checkingSession={session.isPending || session.isRefetching}
      refetchSession={session.refetch}
    />
  );
}

function ConnectedAppsAccountCard({
  userId,
  checkingSession,
  refetchSession,
}: {
  userId?: string;
  checkingSession: boolean;
  refetchSession: () => Promise<void>;
}) {
  const { t } = useTranslation(["account", "common", "notifications"]);
  const locale = useLocale();
  const queryClient = useQueryClient();
  const heading = useRef<HTMLHeadingElement>(null);
  const triggers = useRef(new Map<string, HTMLButtonElement>());
  const activeRemovals = useRef(new Set<string>());
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(() => new Set());
  const options = connectedAppsOptions(userId ?? "");
  const apps = useQuery({
    ...options,
    enabled: Boolean(userId) && !checkingSession,
  });

  useEffect(() => {
    const active = activeRemovals.current;
    return () => active.clear();
  }, []);

  async function disconnectApp(id: string) {
    const active = activeRemovals.current;
    if (active.has(id)) return false;
    active.add(id);
    setPendingIds(new Set(active));
    try {
      if (!navigator.onLine) throw new Error("Offline");
      const gone = await requestDisconnect(id);
      if (!active.has(id)) return false;
      await queryClient.cancelQueries({ queryKey: options.queryKey, exact: true });
      if (!active.has(id)) return false;
      if (gone) {
        queryClient.setQueryData(options.queryKey, (apps) => apps?.filter((app) => app.id !== id));
      } else if (queryClient.getQueryState(options.queryKey)) {
        const apps = await queryClient.fetchQuery({ ...options, staleTime: 0 });
        if (apps.some((app) => app.id === id)) throw new Error("The app is still connected");
      }
      return active.has(id);
    } catch {
      if (active.has(id)) {
        toast({ description: t("connectedApps.disconnectError"), variant: "destructive" });
      }
      return false;
    } finally {
      if (active.delete(id)) setPendingIds(new Set(active));
    }
  }

  return (
    <SettingsCard
      title={
        <h2 ref={heading} tabIndex={-1}>
          {t("connectedApps.title")}
        </h2>
      }
      data-testid="connected-apps-card"
    >
      {checkingSession || (apps.isPending && Boolean(userId)) ? (
        <div className="space-y-2" role="status">
          <span className="sr-only">{t("connectedApps.loading")}</span>
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      ) : !userId || apps.isError ? (
        <div className="text-muted-foreground flex flex-col items-center gap-3 py-8 text-sm">
          <CircleAlert className="text-destructive size-8" aria-hidden />
          <p role="alert">{t("connectedApps.loadError")}</p>
          <Button
            variant="outline"
            size="sm"
            disabled={apps.isFetching}
            onClick={() => void (userId ? apps.refetch() : refetchSession())}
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
          {apps.data.map((app, index, rows) => {
            const appName = app.name ?? t("notifications:unnamedApp");
            const date = formatShortDate(app.createdAt, locale);
            const sharedName = rows.some(
              (other) =>
                other.id !== app.id &&
                (other.name ?? t("notifications:unnamedApp")) === appName &&
                formatShortDate(other.createdAt, locale) === date,
            );
            const name = sharedName ? `${appName} (${app.clientId})` : appName;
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
                  <p className="text-sm font-medium">
                    <bdi>{name}</bdi>
                  </p>
                  <p className="text-muted-foreground mt-0.5 text-xs">
                    {t("connectedApps.connectedOn", { date })}
                  </p>
                </div>
                <div>
                  <DisconnectAppDialog
                    name={name}
                    date={date}
                    pending={pendingIds.has(app.id)}
                    onDisconnect={() => disconnectApp(app.id)}
                    setTrigger={(button) => {
                      if (button) triggers.current.set(app.id, button);
                      else triggers.current.delete(app.id);
                    }}
                    focusAfterRemoval={() => {
                      const neighbor =
                        rows.at(index + 1) ?? (index > 0 ? rows.at(index - 1) : undefined);
                      const target = neighbor ? triggers.current.get(neighbor.id) : undefined;
                      (target ?? heading.current)?.focus();
                    }}
                  />
                </div>
                <div className="col-span-2 sm:col-span-1">
                  {permissionKeys.length ? (
                    <ul className="text-muted-foreground list-disc space-y-0.5 pl-4 text-sm">
                      {permissionKeys.map((key) => (
                        <li key={key}>{t(`common:${key}`)}</li>
                      ))}
                    </ul>
                  ) : app.scopes.length === 1 && app.scopes.includes("openid") ? (
                    <p className="text-muted-foreground text-sm">
                      {t("common:auth.consent.signIn")}
                    </p>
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
