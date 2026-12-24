"use client";

import { ApiErrorDetail } from "@/components/shared/api-error-detail";
import { useRegisterIotDevice } from "@/hooks/iot/useRegisterIotDevice/useRegisterIotDevice";
import { useLocale } from "@/hooks/useLocale";
import type { ApiErrorText } from "@/util/apiError";
import { describeApiError } from "@/util/apiError";
import { getSensorFamilyLabel } from "@/util/sensor-family";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { zRegisterIotDeviceBody } from "@repo/api/domains/iot/iot.schema";
import { zSensorFamily } from "@repo/api/domains/protocol/protocol.schema";
import { useTranslation } from "@repo/i18n";
import { Alert, AlertDescription } from "@repo/ui/components/alert";
import { Button } from "@repo/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@repo/ui/components/form";
import { Input } from "@repo/ui/components/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";
import { toast } from "@repo/ui/hooks/use-toast";

import { OrganizationPicker } from "../organizations/organization-picker";
import { familyHoldsCredentials } from "./device-next-action";

// Name stays optional without the contract's min(1) so an empty field is valid in the form;
// it is stripped before submit.
const registerIotDeviceFormSchema = zRegisterIotDeviceBody.extend({
  name: z.string().max(255).optional(),
});

// Phones register themselves through the app, never through this dialog.
const registrableFamilies = zSensorFamily.options.filter((value) => value !== "mobile");

type RegisterIotDeviceFormValues = z.infer<typeof registerIotDeviceFormSchema>;

interface RegisterIotDeviceDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Prefill for the register stitch: hardware just seen over a local connection. */
  defaultSerialNumber?: string;
  defaultDeviceType?: RegisterIotDeviceFormValues["deviceType"];
}

export function RegisterIotDeviceDialog({
  open,
  onOpenChange,
  defaultSerialNumber,
  defaultDeviceType,
}: RegisterIotDeviceDialogProps) {
  const { t } = useTranslation("iot");
  const { t: tCommon } = useTranslation("common");
  const locale = useLocale();
  const router = useRouter();
  const [submitError, setSubmitError] = useState<ApiErrorText | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setSubmitError(null);
  }

  const form = useForm<RegisterIotDeviceFormValues>({
    resolver: zodResolver(registerIotDeviceFormSchema),
    defaultValues: {
      serialNumber: defaultSerialNumber ?? "",
      deviceType: defaultDeviceType,
      name: "",
    },
  });

  const { mutate: registerIotDevice, isPending } = useRegisterIotDevice({
    // Success routes onward: the fresh detail page is where the next step
    // (issuing a certificate) lives, and the toast names it for a family that has one.
    onSuccess: (created) => {
      const hasCredentialsStep = familyHoldsCredentials(created.deviceType);
      toast({
        title: t("iot.devices.dialog.createSuccess"),
        description: hasCredentialsStep ? t("iot.devices.dialog.createSuccessNext") : undefined,
      });
      form.reset();
      onOpenChange(false);
      router.push(`/${locale}/platform/devices/${created.id}`);
    },
  });

  // Unset until a family is chosen, though the form's type says otherwise.
  const selectedFamily: RegisterIotDeviceFormValues["deviceType"] | undefined =
    form.watch("deviceType");

  function familyDescription(): string {
    if (selectedFamily === undefined) {
      return t("iot.devices.dialog.description.default");
    }
    return familyHoldsCredentials(selectedFamily)
      ? t("iot.devices.dialog.description.credentials")
      : t("iot.devices.dialog.description.noCredentials");
  }

  const onSubmit = (values: RegisterIotDeviceFormValues) => {
    setSubmitError(null);

    const name = values.name?.trim();
    registerIotDevice(
      {
        serialNumber: values.serialNumber,
        deviceType: values.deviceType,
        ...(name ? { name } : {}),
        organizationId: values.organizationId,
      },
      {
        onError: (error) => {
          setSubmitError(describeApiError(error, t, locale));
        },
      },
    );
  };

  // Open until the request settles, so its failure always has the dialog to show in.
  const handleOpenChange = (isOpen: boolean) => {
    if (isPending) return;
    onOpenChange(isOpen);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("iot.devices.dialog.title")}</DialogTitle>
          <DialogDescription>{familyDescription()}</DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <FormField
              control={form.control}
              name="serialNumber"
              disabled={isPending}
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t("iot.devices.dialog.serialLabel")}</FormLabel>
                  <FormControl>
                    <Input
                      placeholder={t("iot.devices.dialog.serialPlaceholder")}
                      {...field}
                      trim
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="deviceType"
              disabled={isPending}
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t("iot.devices.dialog.typeLabel")}</FormLabel>
                  <Select onValueChange={field.onChange} value={field.value} disabled={isPending}>
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue placeholder={t("iot.devices.dialog.typePlaceholder")} />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {registrableFamilies.map((value) => (
                        <SelectItem key={value} value={value}>
                          {getSensorFamilyLabel(value)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="name"
              disabled={isPending}
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t("iot.devices.dialog.nameLabel")}</FormLabel>
                  <FormControl>
                    <Input
                      placeholder={t("iot.devices.dialog.namePlaceholder")}
                      {...field}
                      value={field.value ?? ""}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="organizationId"
              disabled={isPending}
              render={({ field }) => (
                <FormItem>
                  <OrganizationPicker
                    id="register-device-organization"
                    value={field.value ?? undefined}
                    onChange={(organizationId) => field.onChange(organizationId ?? undefined)}
                    disabled={isPending}
                  />
                  <FormMessage />
                </FormItem>
              )}
            />

            {submitError !== null && (
              <Alert variant="destructive">
                <AlertDescription>
                  {t("iot.devices.dialog.createError")}
                  <ApiErrorDetail error={submitError} />
                </AlertDescription>
              </Alert>
            )}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => handleOpenChange(false)}
                disabled={isPending}
              >
                {tCommon("common.cancel")}
              </Button>
              <Button type="submit" disabled={isPending}>
                {isPending ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Plus className="mr-2 h-4 w-4" aria-hidden />
                )}
                {t("iot.devices.dialog.submit")}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
