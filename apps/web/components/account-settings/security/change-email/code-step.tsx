"use client";

import { Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useConfirmEmailChange } from "~/hooks/auth/useConfirmEmailChange/useConfirmEmailChange";
import { useRequestEmailChange } from "~/hooks/auth/useRequestEmailChange/useRequestEmailChange";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import {
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@repo/ui/components/input-otp";

import { changeEmailErrorKey } from "./change-email-error";
import type { ChangeEmailError } from "./change-email-error";

const OTP_LENGTH = 6;
const ONLY_DIGITS = "^[0-9]+$";
const RESEND_COOLDOWN_SECONDS = 30;

export function ChangeEmailCodeStep({
  newEmail,
  onConfirmed,
  onBack,
  onSessionTooOld,
  onBusyChange,
}: {
  newEmail: string;
  onConfirmed: () => void;
  onBack: () => void;
  onSessionTooOld: () => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const { t } = useTranslation("account");
  const [otp, setOtp] = useState("");
  const [errorKey, setErrorKey] = useState<ReturnType<typeof changeEmailErrorKey> | null>(null);
  // A code was sent just before this step showed, so the wait starts with it.
  const [countdown, setCountdown] = useState(RESEND_COOLDOWN_SECONDS);
  const requestChange = useRequestEmailChange();
  const confirmChange = useConfirmEmailChange();

  useEffect(() => {
    if (countdown <= 0) return;
    const timer = setTimeout(() => setCountdown(countdown - 1), 1000);
    return () => clearTimeout(timer);
  }, [countdown]);

  const refused = (error: ChangeEmailError) => {
    if (error.code === "SESSION_NOT_FRESH") onSessionTooOld();
    else setErrorKey(changeEmailErrorKey(error));
  };

  const resend = () => {
    setErrorKey(null);
    onBusyChange(true);
    requestChange.mutate(newEmail, {
      onSuccess: (response) => {
        if (response.error) {
          refused(response.error);
          return;
        }
        setOtp("");
        setCountdown(RESEND_COOLDOWN_SECONDS);
      },
      onError: () => setErrorKey("changeEmail.errorGeneric"),
      onSettled: () => onBusyChange(false),
    });
  };

  const confirm = (code: string) => {
    // A resend replaces the code, so the one being typed may no longer be the one that works.
    if (code.length !== OTP_LENGTH || confirmChange.isPending || requestChange.isPending) return;
    setErrorKey(null);
    onBusyChange(true);
    confirmChange.mutate(
      { newEmail, otp: code },
      {
        onSuccess: (response) => {
          if (response.error) {
            refused(response.error);
            return;
          }
          onConfirmed();
        },
        onError: () => setErrorKey("changeEmail.errorGeneric"),
        onSettled: () => onBusyChange(false),
      },
    );
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    confirm(otp);
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("changeEmail.codeTitle")}</DialogTitle>
        <DialogDescription>
          {t("changeEmail.codeDescription", { email: newEmail })}
        </DialogDescription>
      </DialogHeader>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-2">
          <InputOTP
            maxLength={OTP_LENGTH}
            pattern={ONLY_DIGITS}
            containerClassName="justify-center"
            value={otp}
            onChange={setOtp}
            onComplete={confirm}
            aria-label={t("changeEmail.codeLabel")}
            // Its default widens the field past the dialog's edge, which then scrolls sideways.
            pushPasswordManagerStrategy="none"
            autoFocus
          >
            <InputOTPGroup>
              {Array.from({ length: OTP_LENGTH }, (_, index) => (
                <InputOTPSlot key={index} index={index} aria-invalid={!!errorKey} />
              ))}
            </InputOTPGroup>
          </InputOTP>
          {errorKey && (
            <p role="alert" className="text-destructive text-sm font-medium">
              {t(errorKey)}
            </p>
          )}
        </div>
        <p className="text-muted-foreground text-center text-sm">
          {t("changeEmail.resendPrompt")}{" "}
          <Button
            type="button"
            variant="link"
            size="inline"
            disabled={countdown > 0 || requestChange.isPending || confirmChange.isPending}
            onClick={resend}
          >
            {countdown > 0 ? `${t("changeEmail.resend")} (${countdown}s)` : t("changeEmail.resend")}
          </Button>
        </p>
        <p className="text-muted-foreground text-center text-sm">{t("changeEmail.noCodeHint")}</p>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={onBack}
            disabled={confirmChange.isPending || requestChange.isPending}
          >
            {t("changeEmail.back")}
          </Button>
          <Button
            type="submit"
            disabled={
              otp.length !== OTP_LENGTH || confirmChange.isPending || requestChange.isPending
            }
          >
            {confirmChange.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {t("changeEmail.confirm")}
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}
