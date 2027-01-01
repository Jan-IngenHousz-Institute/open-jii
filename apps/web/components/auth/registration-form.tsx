"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import React, { useState, useEffect, useRef } from "react";
import { useForm } from "react-hook-form";
import z from "zod";
import { useConfirmEmailChange } from "~/hooks/auth/useConfirmEmailChange/useConfirmEmailChange";
import { useRefreshSession } from "~/hooks/auth/useRefreshSession/useRefreshSession";
import { useRequestEmailChange } from "~/hooks/auth/useRequestEmailChange/useRequestEmailChange";
import { useCreateUserProfile } from "~/hooks/profile/useCreateUserProfile/useCreateUserProfile";
import { getAuthCallback, navigateFromAuth } from "~/lib/auth-callback";
import { orpc } from "~/lib/orpc";
import { parseApiError } from "~/util/apiError";

import { useSession } from "@repo/auth/client";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { Form } from "@repo/ui/components/form";
import { toast } from "@repo/ui/hooks/use-toast";

import { RegistrationFields } from "./registration-fields";
import { RegistrationOtpVerification } from "./registration-otp-verification";

export interface Registration {
  firstName?: string;
  lastName?: string;
  email?: string;
  acceptedTerms?: boolean;
  newsletterOptIn?: boolean;
  otp?: string;
}

// Mailchimp calls have no timeout, so a hung subscription must not keep someone on the form.
const NEWSLETTER_WAIT_MS = 5_000;

function leavesThisOrigin(destination: string): boolean {
  return new URL(destination, window.location.href).origin !== window.location.origin;
}

async function settleWithin(promise: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const elapsed = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  try {
    await Promise.race([promise, elapsed]);
  } finally {
    clearTimeout(timer);
  }
}

export function RegistrationForm({
  callbackUrl,
  termsData: initialTerms,
  userEmail,
  emailOnly = false,
}: {
  callbackUrl?: string;
  termsData: { title: React.ReactNode; content: React.ReactNode; version: string | null };
  userEmail?: string;
  emailOnly?: boolean;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  // Email verification can revalidate the page. Keep the document and its version together
  // until this registration finishes, even if a new edition is published in the meantime.
  const [termsData] = useState(initialTerms);
  const [isPending, setIsPending] = useState(false);
  const [codeRequested, setCodeRequested] = useState(false);
  const [pendingEmail, setPendingEmail] = useState("");
  // The account takes the address once the code is accepted, and the library refuses to
  // confirm it a second time, so a retry after a later step fails must skip the confirm. The
  // address can no longer be edited or sent a new code either: the server refuses both.
  const [confirmedEmail, setConfirmedEmail] = useState<string | null>(null);
  const addressTaken = confirmedEmail === pendingEmail;
  const newsletterOptInRef = useRef(false);
  const { data: session } = useSession();
  const refreshSession = useRefreshSession();
  const requestEmailChange = useRequestEmailChange();
  const confirmEmailChange = useConfirmEmailChange();
  const subscribeNewsletter = useMutation(orpc.newsletter.subscribeDirect.mutationOptions());

  const isValidEmailCheck = z.string().email().safeParse(userEmail).success;
  const needsEmailVerification = !isValidEmailCheck;
  // Email confirmation can refresh the page props before the profile save finishes.
  const showOTPInput = needsEmailVerification && codeRequested;
  const OTP_LENGTH = 6;

  const registrationSchema = z
    .object({
      firstName: z.string().optional(),
      lastName: z.string().optional(),
      email: z.string().optional(),
      acceptedTerms: z.boolean().optional(),
      newsletterOptIn: z.boolean().optional(),
      otp: z.string().optional(),
    })
    .superRefine((data, ctx) => {
      const addIssue = (path: string, message: string) =>
        ctx.addIssue({ code: "custom", message, path: [path] });

      if (emailOnly) {
        if (!data.email) addIssue("email", t("auth.emailRequired"));
        else if (!z.string().email().safeParse(data.email).success)
          addIssue("email", t("registration.emailInvalid"));
      } else {
        if (!data.firstName || data.firstName.length < 2)
          addIssue("firstName", t("registration.firstNameError"));
        if (!data.lastName || data.lastName.length < 2)
          addIssue("lastName", t("registration.lastNameError"));
        if (!isValidEmailCheck) {
          if (!data.email) addIssue("email", t("auth.emailRequired"));
          else if (!z.string().email().safeParse(data.email).success)
            addIssue("email", t("registration.emailInvalid"));
        }
        if (!termsData.version) addIssue("acceptedTerms", t("errors.termsUnavailable"));
        else if (!data.acceptedTerms) addIssue("acceptedTerms", t("registration.acceptTermsError"));
      }

      if (showOTPInput && data.otp?.length !== OTP_LENGTH) addIssue("otp", t("auth.otpError"));
    });

  const form = useForm<Registration>({
    resolver: zodResolver(registrationSchema),
    defaultValues: {
      firstName: "",
      lastName: "",
      email: "",
      acceptedTerms: false,
      newsletterOptIn: false,
      otp: "",
    },
  });

  const completeRegistration = async (newsletterOptIn = false) => {
    const destination = getAuthCallback(callbackUrl);
    // Refreshing the session revalidates the register page, which sends a sibling-app sign-in back
    // to its app as a full page load and aborts any request still in flight. So the opt-in is sent
    // first, and only a cross-origin destination waits for it, before the session is refreshed.
    if (newsletterOptIn) {
      const subscription = subscribeNewsletter.mutateAsync(undefined).catch((error: unknown) => {
        const isForgottenEmail = parseApiError(error)?.code === "MAILCHIMP_FORGOTTEN_EMAIL";
        toast({
          description: isForgottenEmail
            ? t("registration.newsletterForgottenEmail")
            : t("registration.newsletterOptInError"),
        });
      });
      if (leavesThisOrigin(destination)) await settleWithin(subscription, NEWSLETTER_WAIT_MS);
    }

    const res = await refreshSession.mutateAsync();

    if (!res.data?.user.registered) {
      toast({ description: t("registration.errorMessage") || "Registration failed" });
      setIsPending(false);
      return;
    }

    toast({ description: t("registration.successMessage") });
    navigateFromAuth(destination, router);
  };

  const { mutateAsync: createUserProfile } = useCreateUserProfile({
    onSuccess: () => completeRegistration(newsletterOptInRef.current),
  });

  useEffect(() => {
    if (!showOTPInput) return;
    form.setValue("otp", "");
  }, [form, showOTPInput]);

  function handleEditEmail() {
    setCodeRequested(false);
    form.setValue("otp", "");
  }

  async function onSubmit(data: Registration) {
    if (isPending) return;
    setIsPending(true);

    try {
      // User needs to verify an email address and hasn't entered the OTP yet
      if (needsEmailVerification && data.email && !showOTPInput) {
        const otpRes = await requestEmailChange.mutateAsync(data.email);

        if (otpRes.error) {
          form.setError("email", {
            type: "manual",
            message: otpRes.error.message,
          });
          return;
        }

        setPendingEmail(data.email);
        setCodeRequested(true);
        return;
      }

      // User has entered OTP, verify it.
      if (showOTPInput && data.otp) {
        if (!addressTaken) {
          const result = await confirmEmailChange.mutateAsync({
            newEmail: pendingEmail,
            otp: data.otp,
          });

          if (result.error) {
            form.setError("otp", {
              type: "manual",
              message: result.error.message,
            });
            return;
          }
          setConfirmedEmail(pendingEmail);
        }

        // The profile already exists, so the account is registered.
        if (emailOnly) {
          await completeRegistration();
          return;
        }
      }

      newsletterOptInRef.current = data.newsletterOptIn === true;
      await createUserProfile({
        firstName: data.firstName ?? "",
        lastName: data.lastName ?? "",
        avatarUrl: session?.user.image ?? null,
        acceptedTerms: data.acceptedTerms ? true : undefined,
        termsVersion: termsData.version ?? undefined,
      });
    } catch {
      toast({ description: t("registration.errorMessage") || "Registration failed" });
    } finally {
      setIsPending(false);
    }
  }
  return (
    <div className="bg-card text-card-foreground flex w-full flex-col rounded-2xl p-5 shadow-2xl sm:p-6 md:p-10">
      {/* Title */}
      {!showOTPInput && (
        <div className="mb-4 text-left">
          <h1 className="text-2xl font-bold">
            {emailOnly ? t("registration.emailOnlyTitle") : t("registration.title")}
          </h1>
          <p className="text-muted-foreground mt-2">
            {emailOnly ? t("registration.emailOnlyDescription") : t("registration.description")}
          </p>
        </div>
      )}

      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
          {showOTPInput && (
            <RegistrationOtpVerification
              form={form}
              pendingEmail={pendingEmail}
              isPending={isPending}
              setIsPending={setIsPending}
              onEditEmail={addressTaken ? undefined : handleEditEmail}
              canResendCode={!addressTaken}
              onComplete={() => form.handleSubmit(onSubmit)()}
              OTP_LENGTH={OTP_LENGTH}
            />
          )}

          {!showOTPInput && (
            <RegistrationFields
              form={form}
              isPending={isPending}
              needsEmailVerification={needsEmailVerification}
              termsData={termsData}
              emailOnly={emailOnly}
            />
          )}

          {/* Submit */}
          <Button type="submit" className="w-full" disabled={isPending}>
            {isPending ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                {t("registration.registering")}
              </>
            ) : needsEmailVerification && !showOTPInput ? (
              t("registration.continueWithEmailVerification")
            ) : showOTPInput ? (
              t("registration.verifyAndRegister")
            ) : (
              t("registration.register")
            )}
          </Button>
        </form>
      </Form>

      <div className="flex-1" />
    </div>
  );
}
