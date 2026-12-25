"use client";

import { useRegisterIotDevice } from "@/hooks/iot/useRegisterIotDevice/useRegisterIotDevice";
import { useLocale } from "@/hooks/useLocale";
import { describeApiError } from "@/util/apiError";
import { getSensorFamilyLabel } from "@/util/sensor-family";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { isMultispeqAddress, zRegisterIotDeviceFields } from "@repo/api/domains/iot/iot.schema";
import { zSensorFamily } from "@repo/api/domains/protocol/protocol.schema";
import { useTranslation } from "@repo/i18n";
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

type Translate = ReturnType<typeof useTranslation>["t"];

// Name stays optional without the contract's min(1) so an empty field is valid in the form;
// it is stripped before submit. The contract refuses a MultispeQ serial that is not a full
// address too, in English; the form says it in words.
function registerIotDeviceFormSchema(t: Translate) {
  return zRegisterIotDeviceFields
    .extend({ name: z.string().max(255).optional() })
    .superRefine((values, ctx) => {
      if (values.deviceType === "multispeq" && !isMultispeqAddress(values.serialNumber)) {
        ctx.addIssue({
          code: "custom",
          path: ["serialNumber"],
          message: t("iot.devices.dialog.multispeqAddress"),
        });
      }
    });
}

// Phones register themselves through the app, never through this dialog.
const registrableFamilies = zSensorFamily.options.filter((value) => value !== "mobile");

type RegisterIotDeviceFormValues = z.infer<ReturnType<typeof registerIotDeviceFormSchema>>;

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

  const formSchema = useMemo(() => registerIotDeviceFormSchema(t), [t]);
  const form = useForm<RegisterIotDeviceFormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      serialNumber: defaultSerialNumber ?? "",
      deviceType: defaultDeviceType,
      name: "",
    },
  });

  const { mutate: registerIotDevice, isPending } = useRegisterIotDevice({
    // Success routes onward: the fresh detail page is where the next step
    // (issuing a certificate) lives, and the toast names it.
    onSuccess: (created) => {
      toast({
        title: t("iot.devices.dialog.createSuccess"),
        description: t("iot.devices.dialog.createSuccessNext"),
      });
      form.reset();
      onOpenChange(false);
      router.push(`/${locale}/platform/devices/${created.id}`);
    },
  });

  const onSubmit = (values: RegisterIotDeviceFormValues) => {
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
          toast({
            title: t("iot.devices.dialog.createError"),
            description: describeApiError(error, t, locale).text,
            variant: "destructive",
          });
        },
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("iot.devices.dialog.title")}</DialogTitle>
          <DialogDescription>{t("iot.devices.dialog.description")}</DialogDescription>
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

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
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
