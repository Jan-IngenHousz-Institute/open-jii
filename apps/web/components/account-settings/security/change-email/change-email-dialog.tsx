"use client";

import { useState } from "react";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { Dialog, DialogContent, DialogTrigger } from "@repo/ui/components/dialog";

import { ChangeEmailAddressStep } from "./address-step";
import { ChangeEmailCodeStep } from "./code-step";
import { ChangeEmailDoneStep } from "./done-step";

type Step = "address" | "code" | "done";

export function ChangeEmailDialog({ currentEmail }: { currentEmail: string }) {
  const { t } = useTranslation("account");
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>("address");
  const [newEmail, setNewEmail] = useState("");
  const [typedEmail, setTypedEmail] = useState("");
  const [previousEmail, setPreviousEmail] = useState("");
  const [confirming, setConfirming] = useState(false);

  // The stale-session toast comes from the hooks; the dialog only gets out of its way.
  const close = () => {
    setOpen(false);
    setStep("address");
    setNewEmail("");
    setTypedEmail("");
    setPreviousEmail("");
    setConfirming(false);
  };

  const handleOpenChange = (next: boolean) => {
    if (next) {
      setOpen(true);
      return;
    }
    // Closing mid-confirmation would unmount the step that shows the result.
    if (!confirming) close();
  };

  const handleCodeSent = (sentTo: string, typed: string) => {
    setNewEmail(sentTo);
    setTypedEmail(typed);
    // Captured now: the session holds the new address once it is confirmed.
    setPreviousEmail(currentEmail);
    setStep("code");
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          {t("changeEmail.button")}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md" showCloseButton={step !== "done"}>
        {step === "address" && (
          <ChangeEmailAddressStep
            currentEmail={currentEmail}
            typedEmail={typedEmail}
            onCodeSent={handleCodeSent}
            onCancel={close}
            onSessionTooOld={close}
          />
        )}
        {step === "code" && (
          <ChangeEmailCodeStep
            newEmail={newEmail}
            onConfirmed={() => setStep("done")}
            onBack={() => setStep("address")}
            onSessionTooOld={close}
            onConfirmingChange={setConfirming}
          />
        )}
        {step === "done" && (
          <ChangeEmailDoneStep newEmail={newEmail} previousEmail={previousEmail} onDone={close} />
        )}
      </DialogContent>
    </Dialog>
  );
}
