"use client";

import { CircleCheck } from "lucide-react";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import {
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";

export function ChangeEmailDoneStep({
  newEmail,
  previousEmail,
  onDone,
}: {
  newEmail: string;
  previousEmail: string;
  onDone: () => void;
}) {
  const { t } = useTranslation("account");

  return (
    <>
      <DialogHeader className="items-center text-center sm:text-center">
        <CircleCheck className="text-primary h-10 w-10" aria-hidden="true" />
        <DialogTitle>{t("changeEmail.doneTitle")}</DialogTitle>
        <DialogDescription>
          {t("changeEmail.doneBody", { email: newEmail, previousEmail })}
        </DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <Button className="w-full" onClick={onDone} autoFocus>
          {t("changeEmail.done")}
        </Button>
      </DialogFooter>
    </>
  );
}
