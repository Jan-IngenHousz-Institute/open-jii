import { CircleAlert, Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { RefCallback } from "react";
import { useDeleteConnectedApp } from "~/hooks/auth/useDeleteConnectedApp/useDeleteConnectedApp";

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

export function DisconnectAppDialog({
  id,
  name,
  date,
  setTrigger,
  focusAfterRemoval,
}: {
  id: string;
  name: string;
  date: string;
  setTrigger: RefCallback<HTMLButtonElement>;
  focusAfterRemoval: () => void;
}) {
  const { t } = useTranslation("account");
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const { disconnect, isPending, error, reset } = useDeleteConnectedApp(id);
  const label = t("connectedApps.disconnectNamed", {
    name: `\u2068${name.replace(/\p{Bidi_Control}/gu, "")}\u2069`,
    date,
  });

  useEffect(() => {
    if (error) cancel.current?.focus();
  }, [error]);

  function handleOpenChange(next: boolean) {
    if (isPending) return;
    reset();
    setOpen(next);
  }

  return (
    <AlertDialog open={open} onOpenChange={handleOpenChange}>
      <AlertDialogTrigger asChild>
        <Button
          ref={(button) => {
            trigger.current = button;
            setTrigger(button);
          }}
          variant="outline"
          size="sm"
          className="w-full max-sm:h-10 sm:w-auto"
          aria-label={label}
        >
          {t("connectedApps.disconnect")}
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
              components={{ app: <bdi className="text-foreground font-medium">{name}</bdi> }}
            />
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && (
          <p role="alert" className="text-foreground flex items-start gap-2 text-sm">
            <CircleAlert className="text-destructive mt-0.5 size-4 shrink-0" aria-hidden />
            {t("connectedApps.disconnectError")}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel ref={cancel} disabled={isPending}>
            {t("passkeys.cancel")}
          </AlertDialogCancel>
          <Button
            variant="destructive"
            className="hover:bg-destructive hover:underline"
            onClick={disconnect}
            disabled={isPending}
          >
            {isPending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {isPending ? t("connectedApps.disconnecting") : t("connectedApps.disconnect")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
