"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2, Pencil } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { getAuthCallback, getExpiredOAuthReturn, navigateFromAuth } from "~/lib/auth-callback";
import { getOAuthErrorReturn } from "~/lib/oauth-redirect";

import { cancelPasskeyCeremony, didFollowAppRedirect } from "@repo/auth/client";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@repo/ui/components/form";
import { Input } from "@repo/ui/components/input";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@repo/ui/components/input-otp";
import { toast } from "@repo/ui/hooks/use-toast";

import { useSignInEmail } from "../../hooks/auth/useSignInEmail/useSignInEmail";
import {
  PasskeySignInError,
  useSignInPasskey,
} from "../../hooks/auth/useSignInPasskey/useSignInPasskey";
import { useVerifyEmail } from "../../hooks/auth/useVerifyEmail/useVerifyEmail";
import { LastUsedBadge } from "./last-used-badge";

const REGEXP_ONLY_DIGITS_PATTERN = "^[0-9]+$";
const RESEND_COOLDOWN_SECONDS = 30;
const OTP_LENGTH = 6;

interface EmailLoginFormProps {
  callbackUrl: string | undefined;
  locale: string;
  onShowOTPChange?: (showOTP: boolean) => void;
  isLastUsed?: boolean;
}

export function EmailLoginForm({
  callbackUrl,
  locale,
  onShowOTPChange,
  isLastUsed,
}: EmailLoginFormProps) {
  const { t } = useTranslation();
  const router = useRouter();
  const [showOTPInput, setShowOTPInput] = useState(false);
  const [email, setEmail] = useState("");
  const [countdown, setCountdown] = useState(0);
  // Mirrors showOTPInput for the mount effect's async callback; only the step handlers write it.
  const isOnCodeStep = useRef(false);

  const signInEmailMutation = useSignInEmail();
  const verifyEmailMutation = useVerifyEmail();
  // The autofill attempt reports its own failures, see handleAutofillPasskeyError.
  const signInPasskeyMutation = useSignInPasskey({ errorToast: false });
  const isPending = signInEmailMutation.isPending || verifyEmailMutation.isPending;

  // A cancelled ceremony is routine: the person ignored autofill and signed in another way.
  function handleAutofillPasskeyError(error: unknown) {
    const isCeremonyCancelled = error instanceof PasskeySignInError && error.isCeremonyCancelled;
    if (isCeremonyCancelled) return;

    const destination = getOAuthErrorReturn(locale, error);
    if (destination) {
      navigateFromAuth(destination, router);
      return;
    }

    // The attempt starts by itself, so until a passkey is picked its failure is not theirs to fix.
    const hasPickedPasskey = error instanceof PasskeySignInError && error.hasPickedPasskey;
    if (!hasPickedPasskey) return;

    toast({ description: t("auth.passkeyError"), variant: "destructive" });
  }

  function handleAutofillPasskeySuccess({
    data,
    isRefreshed,
  }: {
    data: unknown;
    isRefreshed: boolean;
  }) {
    if (didFollowAppRedirect(data)) return;
    navigateFromAuth(getExpiredOAuthReturn(locale) ?? getAuthCallback(callbackUrl), router, {
      isFullLoad: !isRefreshed,
    });
  }

  useEffect(() => {
    if (countdown > 0) {
      const timer = setTimeout(() => setCountdown(countdown - 1), 1000);
      return () => clearTimeout(timer);
    }
  }, [countdown]);

  // Conditional UI: preload passkeys so the browser can offer them in the
  // email field's autofill (autocomplete="... webauthn"). Resolves only if
  // the user picks a passkey; expected to reject when ignored or aborted.
  useEffect(() => {
    // Typed as optional: older browsers lack the WebAuthn API entirely.
    const publicKeyCredential = (
      window as {
        PublicKeyCredential?: { isConditionalMediationAvailable?: () => Promise<boolean> };
      }
    ).PublicKeyCredential;
    const availability = publicKeyCredential?.isConditionalMediationAvailable?.();
    if (!availability) return;
    let cancelled = false;
    void availability
      .then((supported) => {
        // The attempt needs the email step's webauthn input.
        const hasLeftEmailStep = cancelled || isOnCodeStep.current;
        if (!supported || hasLeftEmailStep) return;
        // Per-call callbacks, unlike a mutateAsync chain, stop firing on unmount or reset.
        signInPasskeyMutation.mutate(
          { autoFill: true },
          { onSuccess: handleAutofillPasskeySuccess, onError: handleAutofillPasskeyError },
        );
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      cancelPasskeyCeremony();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once on mount
  }, []);

  const emailSchema = z.object({
    email: z.string().min(1, t("auth.emailRequired")).email(t("auth.emailInvalid")),
  });

  const errorMessage = t(
    "auth.otpError",
    "The code you entered is invalid or has expired. Please try again or request a new one.",
  );

  const otpSchema = z.object({
    code: z.string().length(OTP_LENGTH, errorMessage),
  });

  type EmailFormData = z.infer<typeof emailSchema>;
  type OTPFormData = z.infer<typeof otpSchema>;

  const emailForm = useForm<EmailFormData>({
    resolver: zodResolver(emailSchema),
    defaultValues: { email: "" },
  });

  const otpForm = useForm<OTPFormData>({
    resolver: zodResolver(otpSchema),
    defaultValues: { code: "" },
  });

  async function handleEmailSubmit(data: EmailFormData) {
    if (isPending) return;

    try {
      const res = await signInEmailMutation.mutateAsync(data.email);
      if (res.error) {
        return;
      }

      // The user chose the OTP path, so end conditional WebAuthn before the
      // browser can carry its credential picker into the platform route.
      cancelPasskeyCeremony();
      // Cancelling misses an attempt still fetching its options, so drop its late result too.
      signInPasskeyMutation.reset();
      isOnCodeStep.current = true;
      setEmail(data.email);
      setShowOTPInput(true);
      onShowOTPChange?.(true);
      setCountdown(RESEND_COOLDOWN_SECONDS);
    } catch {
      emailForm.setError("email", {
        message: t("auth.emailSendError", "Something went wrong. Please try again."),
      });
    }
  }

  async function handleOTPSubmit(data: OTPFormData) {
    if (isPending) return;

    try {
      const result = await verifyEmailMutation.mutateAsync({ email, code: data.code });

      if (result.error) {
        const destination = getOAuthErrorReturn(locale, result.error);
        if (destination) {
          navigateFromAuth(destination, router);
          return;
        }
        otpForm.setError("code", { message: errorMessage });
        return;
      }

      if (didFollowAppRedirect(result.data)) return;

      const isRegistered = result.data.user.registered;
      const destination =
        getExpiredOAuthReturn(locale) ?? (callbackUrl ? getAuthCallback(callbackUrl) : undefined);

      if (!isRegistered) {
        const registerUrl = destination
          ? `/${locale}/register?callbackUrl=${encodeURIComponent(destination)}`
          : `/${locale}/register`;
        navigateFromAuth(registerUrl, router);
      } else {
        navigateFromAuth(destination ?? getAuthCallback(undefined), router);
      }
    } catch {
      otpForm.setError("code", { message: errorMessage });
    }
  }

  async function handleResendCode() {
    if (isPending || countdown > 0) return;

    try {
      await signInEmailMutation.mutateAsync(email);
      setCountdown(RESEND_COOLDOWN_SECONDS);
      otpForm.reset();
    } catch {
      emailForm.setError("email", {
        message: t("auth.emailSendError", "Something went wrong. Please try again."),
      });
    }
  }

  function handleEditEmail() {
    isOnCodeStep.current = false;
    setShowOTPInput(false);
    onShowOTPChange?.(false);
    otpForm.reset();
  }

  if (showOTPInput) {
    return (
      <Form {...otpForm}>
        <form onSubmit={otpForm.handleSubmit(handleOTPSubmit)} className="space-y-4">
          <h2 className="text-xl font-bold">
            {t("auth.checkEmail", "Check your email for a sign-in code")}
          </h2>
          <div className="muted-foreground mb-4 text-sm">
            {t("auth.otpInstructions", "Please enter the 6-digit code we sent to")}{" "}
            <Button
              type="button"
              variant="link"
              size="inline"
              className="font-medium"
              onClick={handleEditEmail}
              aria-label="Edit email address"
            >
              {email} <Pencil className="h-3 w-3" aria-hidden="true" />
            </Button>
          </div>

          <FormField
            control={otpForm.control}
            name="code"
            render={({ field, fieldState }) => (
              <FormItem>
                <FormControl>
                  <InputOTP
                    maxLength={OTP_LENGTH}
                    pattern={REGEXP_ONLY_DIGITS_PATTERN}
                    containerClassName="justify-center"
                    onComplete={() => otpForm.handleSubmit(handleOTPSubmit)()}
                    {...field}
                  >
                    <InputOTPGroup>
                      {Array.from({ length: OTP_LENGTH }, (_, index) => (
                        <InputOTPSlot key={index} index={index} aria-invalid={fieldState.invalid} />
                      ))}
                    </InputOTPGroup>
                  </InputOTP>
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <div className="pt-2">
            <Button
              type="button"
              variant="link"
              size="inline"
              className="text-sm font-medium"
              onClick={handleResendCode}
              disabled={countdown > 0 || isPending}
              aria-label={countdown > 0 ? `Resend code in ${countdown} seconds` : "Resend code"}
            >
              {countdown > 0
                ? `${t("auth.resendCode", "Re-send code")} (${countdown}s)`
                : t("auth.resendCode", "Re-send code")}
            </Button>
          </div>
        </form>
      </Form>
    );
  }

  return (
    <Form {...emailForm}>
      <form onSubmit={emailForm.handleSubmit(handleEmailSubmit)} className="space-y-4">
        <FormField
          control={emailForm.control}
          name="email"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t("auth.email")}</FormLabel>
              <FormControl>
                <Input
                  type="email"
                  autoComplete="username webauthn"
                  placeholder={t("auth.emailPlaceholder")}
                  disabled={isPending}
                  {...field}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        <div className="relative mt-4">
          <Button
            type="submit"
            variant="default"
            className="w-full"
            disabled={isPending || (!emailForm.formState.isValid && emailForm.formState.isDirty)}
          >
            {isPending ? (
              <>
                <Loader2 data-testid="loader" className="mr-2 h-4 w-4 animate-spin" />
                {t("auth.sendingEmail")}
              </>
            ) : (
              t("auth.continueWithEmail")
            )}
          </Button>
          {isLastUsed && <LastUsedBadge />}
        </div>
      </form>
    </Form>
  );
}
