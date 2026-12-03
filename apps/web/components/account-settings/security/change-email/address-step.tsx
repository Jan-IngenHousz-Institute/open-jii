"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { useRequestEmailChange } from "~/hooks/auth/useRequestEmailChange/useRequestEmailChange";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import {
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@repo/ui/components/form";
import { Input } from "@repo/ui/components/input";

import { changeEmailErrorKey } from "./change-email-error";

const normalize = (email: string) => email.trim().toLowerCase();

export function ChangeEmailAddressStep({
  currentEmail,
  typedEmail,
  onCodeSent,
  onCancel,
  onSessionTooOld,
  onBusyChange,
}: {
  currentEmail: string;
  /** What the field held when a code was last sent, so Back shows it again. */
  typedEmail: string;
  onCodeSent: (sentTo: string, typed: string) => void;
  onCancel: () => void;
  onSessionTooOld: () => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const { t } = useTranslation("account");
  const [errorKey, setErrorKey] = useState<ReturnType<typeof changeEmailErrorKey> | null>(null);
  const requestChange = useRequestEmailChange();

  const formSchema = z.object({
    email: z
      .string()
      .trim()
      .email(t("changeEmail.invalidAddress"))
      .refine(
        (email) => normalize(email) !== normalize(currentEmail),
        t("changeEmail.sameAddress"),
      ),
  });
  type FormData = z.infer<typeof formSchema>;

  const form = useForm<FormData>({
    resolver: zodResolver(formSchema),
    defaultValues: { email: typedEmail },
  });

  const sendCode = ({ email }: FormData) => {
    const sentTo = normalize(email);
    setErrorKey(null);
    onBusyChange(true);
    requestChange.mutate(sentTo, {
      onSuccess: (response) => {
        if (response.error) {
          if (response.error.code === "SESSION_NOT_FRESH") onSessionTooOld();
          else setErrorKey(changeEmailErrorKey(response.error));
          return;
        }
        onCodeSent(sentTo, email);
      },
      onError: () => setErrorKey("changeEmail.errorGeneric"),
      onSettled: () => onBusyChange(false),
    });
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("changeEmail.title")}</DialogTitle>
        <DialogDescription>{t("changeEmail.description")}</DialogDescription>
      </DialogHeader>
      <Form {...form}>
        <form onSubmit={form.handleSubmit(sendCode)} className="space-y-4" noValidate>
          <FormField
            control={form.control}
            name="email"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t("changeEmail.label")}</FormLabel>
                <FormControl>
                  <Input type="email" autoComplete="email" {...field} />
                </FormControl>
                <FormDescription>{t("changeEmail.help", { email: currentEmail })}</FormDescription>
                <FormMessage />
                {errorKey && (
                  <p role="alert" className="text-destructive text-sm font-medium">
                    {t(errorKey)}
                  </p>
                )}
              </FormItem>
            )}
          />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={onCancel}
              disabled={requestChange.isPending}
            >
              {t("changeEmail.cancel")}
            </Button>
            <Button type="submit" disabled={requestChange.isPending}>
              {requestChange.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t("changeEmail.sendCode")}
            </Button>
          </DialogFooter>
        </form>
      </Form>
    </>
  );
}
