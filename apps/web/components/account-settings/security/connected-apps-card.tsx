"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleAlert, Loader2, Plug } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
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

type SessionState = "checking" | "unavailable" | "ready";

function isTemporaryFailure(error: Error | { status: number } | null) {
  return (
    error instanceof TypeError ||
    (error !== null && "status" in error && error.status >= 500 && error.status < 600)
  );
}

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
  sessionState,
  refetchSession,
  showTrigger,
  pending,
  failed,
  clearFailure,
  onDisconnect,
  setTrigger,
  focusAfterRemoval,
}: {
  name: string;
  date: string;
  sessionState: SessionState;
  refetchSession: () => Promise<void>;
  showTrigger: boolean;
  pending: boolean;
  failed: boolean;
  clearFailure: () => void;
  onDisconnect: () => Promise<void>;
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

  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (failed && open) cancel.current?.focus();
  }, [failed, open]);

  const error = failed && (
    <p role="alert" className="text-foreground flex items-start gap-2 text-sm">
      <CircleAlert className="text-destructive mt-0.5 size-4 shrink-0" aria-hidden />
      {t("connectedApps.disconnectError")}
    </p>
  );

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return;
        clearFailure();
        setOpen(next);
      }}
    >
      {showTrigger && (
        <AlertDialogTrigger asChild>
          <Button
            ref={(button) => {
              trigger.current = button;
              setTrigger(button);
            }}
            variant="outline"
            size="sm"
            className="w-full max-sm:h-10 sm:w-auto"
            aria-label={pendingInRow ? undefined : label}
            disabled={pendingInRow}
          >
            {pendingInRow ? t("connectedApps.disconnecting") : t("connectedApps.disconnect")}
          </Button>
        </AlertDialogTrigger>
      )}
      {showTrigger && !open && error}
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
            {sessionState === "checking" ? (
              t("connectedApps.loading")
            ) : sessionState === "unavailable" ? (
              <span role="alert">{t("connectedApps.loadError")}</span>
            ) : (
              <Trans
                t={t}
                i18nKey="connectedApps.disconnectConfirm"
                values={{ date }}
                components={{ app: <bdi className="text-foreground font-medium">{name}</bdi> }}
              />
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {sessionState === "ready" && error}
        <AlertDialogFooter>
          <AlertDialogCancel ref={cancel} disabled={pending}>
            {t("passkeys.cancel")}
          </AlertDialogCancel>
          {sessionState === "unavailable" && !pending ? (
            <Button
              variant="outline"
              onClick={() => {
                cancel.current?.focus();
                void refetchSession();
              }}
            >
              {t("passkeys.retry")}
            </Button>
          ) : (
            <Button
              variant="destructive"
              className="hover:bg-destructive hover:underline aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
              aria-disabled={pending || sessionState !== "ready"}
              onClick={() => {
                if (sessionState === "ready") void onDisconnect();
              }}
              disabled={pending}
            >
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              {pending ? t("connectedApps.disconnecting") : t("connectedApps.disconnect")}
            </Button>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function ConnectedAppsCard() {
  const session = useSession();
  const userId =
    session.error && !isTemporaryFailure(session.error) ? undefined : session.data?.user.id;
  const queryClient = useQueryClient();
  useEffect(() => {
    clearConnectedAppsCache(queryClient, userId);
  }, [queryClient, userId]);

  return (
    <ConnectedAppsAccountCard
      key={userId}
      userId={userId}
      sessionState={
        session.isPending || session.isRefetching
          ? "checking"
          : session.error
            ? "unavailable"
            : "ready"
      }
      refetchSession={session.refetch}
    />
  );
}

function ConnectedAppsAccountCard({
  userId,
  sessionState,
  refetchSession,
}: {
  userId?: string;
  sessionState: SessionState;
  refetchSession: () => Promise<void>;
}) {
  const { t } = useTranslation(["account", "common", "notifications"]);
  const locale = useLocale();
  const queryClient = useQueryClient();
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const triggers = useRef(new Map<string, HTMLButtonElement>());
  const activeRemovals = useRef(new Set<string>());
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(() => new Set());
  const [failedId, setFailedId] = useState<string>();
  const options = connectedAppsOptions(userId ?? "");
  const apps = useQuery({
    ...options,
    enabled: Boolean(userId) && sessionState === "ready",
  });

  useEffect(() => {
    const active = activeRemovals.current;
    return () => active.clear();
  }, []);

  async function disconnectApp(id: string) {
    const active = activeRemovals.current;
    if (active.has(id)) return;
    active.add(id);
    setFailedId(undefined);
    setPendingIds(new Set(active));
    try {
      if (!navigator.onLine) throw new Error("Offline");
      const gone = await requestDisconnect(id);
      if (!active.has(id)) return;
      await queryClient.cancelQueries({ queryKey: options.queryKey, exact: true });
      if (!active.has(id)) return;
      if (gone) {
        queryClient.setQueryData(options.queryKey, (apps) => apps?.filter((app) => app.id !== id));
      } else if (queryClient.getQueryState(options.queryKey)) {
        const apps = await queryClient.fetchQuery({ ...options, staleTime: 0 });
        if (apps.some((app) => app.id === id)) throw new Error("The app is still connected");
      }
    } catch {
      if (active.has(id)) setFailedId(id);
    } finally {
      if (active.delete(id)) setPendingIds(new Set(active));
    }
  }

  // Radix portals the dialog outside its row. Omit private row content during session checks
  // without unmounting the dialog, but drop both on an ownership or authorization failure.
  const showList = Boolean(userId) && sessionState === "ready" && apps.isSuccess;
  const keepDialogs =
    Boolean(userId) && (apps.isSuccess || (apps.isRefetchError && isTemporaryFailure(apps.error)));
  const counts = new Map<string, number>();
  const entries = apps.data?.map((app) => {
    const name = app.name ?? t("notifications:unnamedApp");
    const date = formatShortDate(app.createdAt, locale);
    const label = JSON.stringify([name, date]);
    counts.set(label, (counts.get(label) ?? 0) + 1);
    return { ...app, name, date, label };
  });

  return (
    <SettingsCard
      role="region"
      aria-labelledby={headingId}
      title={
        <h2 id={headingId} ref={heading} tabIndex={-1}>
          {t("connectedApps.title")}
        </h2>
      }
      data-testid="connected-apps-card"
    >
      {sessionState === "checking" ||
      (sessionState === "ready" && apps.isPending && Boolean(userId)) ? (
        <div className="space-y-2" role="status">
          <span className="sr-only">{t("connectedApps.loading")}</span>
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      ) : !userId || sessionState === "unavailable" || apps.isError ? (
        <div className="text-muted-foreground flex flex-col items-center gap-3 py-8 text-sm">
          <CircleAlert className="text-destructive size-8" aria-hidden />
          <p role="alert">{t("connectedApps.loadError")}</p>
          <Button
            variant="outline"
            size="sm"
            disabled={apps.isFetching}
            onClick={() =>
              void (userId && sessionState === "ready" ? apps.refetch() : refetchSession())
            }
          >
            {t("passkeys.retry")}
          </Button>
        </div>
      ) : !entries?.length ? (
        <div className="text-muted-foreground flex flex-col items-center gap-2 py-8 text-sm">
          <Plug className="size-8 opacity-50" aria-hidden />
          <p>{t("connectedApps.empty")}</p>
        </div>
      ) : null}
      {keepDialogs && entries?.length ? (
        <ul role="list" className="divide-y rounded-lg border" hidden={!showList}>
          {entries.map((app, index, rows) => {
            const { date } = app;
            const name = counts.get(app.label) === 1 ? app.name : `${app.name} (${app.clientId})`;
            const permissionKeys = getOAuthPermissionKeys(app.scopes);
            return (
              <li
                key={app.id}
                className="grid grid-cols-1 items-start gap-y-3 px-3 py-3.5 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:gap-x-4 sm:gap-y-2 sm:px-4"
              >
                {showList && (
                  <>
                    <div className="bg-muted text-muted-foreground row-span-2 hidden size-10 items-center justify-center rounded-lg sm:flex">
                      <Plug className="size-5" aria-hidden />
                    </div>
                    <div className="wrap-anywhere">
                      <p className="text-sm font-semibold">
                        <bdi>{name}</bdi>
                      </p>
                      <p className="text-muted-foreground mt-0.5 text-xs">
                        {t("connectedApps.connectedOn", { date })}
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
                        <p className="text-muted-foreground text-sm">
                          {t("common:auth.consent.signIn")}
                        </p>
                      ) : (
                        <p className="text-muted-foreground text-sm">
                          {t("connectedApps.permissionsUnavailable")}
                        </p>
                      )}
                    </div>
                  </>
                )}
                <div className="space-y-2 sm:col-start-3 sm:row-start-1 sm:max-w-48">
                  <DisconnectAppDialog
                    name={name}
                    sessionState={sessionState}
                    refetchSession={refetchSession}
                    showTrigger={showList}
                    date={date}
                    failed={failedId === app.id}
                    clearFailure={() => setFailedId(undefined)}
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
              </li>
            );
          })}
        </ul>
      ) : null}
    </SettingsCard>
  );
}
