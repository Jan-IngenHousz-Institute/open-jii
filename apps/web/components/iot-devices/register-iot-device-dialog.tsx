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
import { useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import {
  isMultispeqAddress,
  multispeqAddressHolds,
  zRegisterIotDeviceFields,
} from "@repo/api/domains/iot/iot.schema";
import type { IotDevice } from "@repo/api/domains/iot/iot.schema";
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

type Translate = ReturnType<typeof useTranslation>["t"];

// Name stays optional without the contract's min(1) so an empty field is valid in the form;
// it is stripped before submit. The contract refuses a MultispeQ serial that is not a full
// address too, in English; the form says it, and checks the bytes the unit reported, in words.
function registerIotDeviceFormSchema(
  t: Translate,
  reportedAddressPart: string | undefined,
  requiresName: boolean,
) {
  return zRegisterIotDeviceFields
    .extend({ name: z.string().max(255).optional() })
    .superRefine((values, ctx) => {
      const isNameMissing = requiresName && (values.name?.trim() ?? "") === "";
      if (isNameMissing) {
        ctx.addIssue({
          code: "custom",
          path: ["name"],
          message: t("iot.devices.dialog.nameRequired"),
        });
      }

      if (values.deviceType !== "multispeq") {
        return;
      }
      const isAddress = isMultispeqAddress(values.serialNumber);
      const isOtherUnit =
        isAddress &&
        reportedAddressPart !== undefined &&
        !multispeqAddressHolds(values.serialNumber, reportedAddressPart);
      if (!isAddress) {
        ctx.addIssue({
          code: "custom",
          path: ["serialNumber"],
          message: t("iot.devices.dialog.multispeqAddress"),
        });
      } else if (isOtherUnit) {
        ctx.addIssue({
          code: "custom",
          path: ["serialNumber"],
          message: t("iot.devices.dialog.multispeqAddressPart", { reported: reportedAddressPart }),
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
  /** Fixes the device type, for a caller that already knows the unit's family. */
  deviceType?: RegisterIotDeviceFormValues["deviceType"];
  defaultName?: string;
  /** The four bytes of its address a MultispeQ reported, which the typed address has to hold. */
  reportedAddressPart?: string;
  /** Fixes the organization the device lands in, for a caller that already knows it. */
  organizationId?: string;
  /** The organization the picker opens on; the operator can still choose another. */
  defaultOrganizationId?: string;
  /** Keeps the caller on its page and hands it the new device, instead of opening the device's page. */
  onRegistered?: (device: IotDevice) => void;
  /** Asks for the name, for a unit whose next step writes it on board. */
  requiresName?: boolean;
}

export function RegisterIotDeviceDialog({
  open,
  onOpenChange,
  defaultSerialNumber,
  defaultDeviceType,
  deviceType,
  defaultName,
  reportedAddressPart,
  organizationId,
  defaultOrganizationId,
  onRegistered,
  requiresName = false,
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

  const formSchema = useMemo(
    () => registerIotDeviceFormSchema(t, reportedAddressPart, requiresName),
    [t, reportedAddressPart, requiresName],
  );
  const form = useForm<RegisterIotDeviceFormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      serialNumber: defaultSerialNumber ?? "",
      deviceType: deviceType ?? defaultDeviceType,
      name: defaultName ?? "",
      organizationId: organizationId ?? defaultOrganizationId,
    },
  });
  const isOrganizationFixed = organizationId !== undefined;
  const isDeviceTypeFixed = deviceType !== undefined;
  const isStayingOnPage = onRegistered !== undefined;
  // An answer without a reason code would only have the server's English to say.
  const hasOwnSentence = submitError !== null && submitError.kind !== "message";
  const nameLabel = requiresName
    ? t("iot.devices.dialog.nameLabelRequired")
    : t("iot.devices.dialog.nameLabel");

  const { mutate: registerIotDevice, isPending } = useRegisterIotDevice({
    // Without onRegistered, success routes to the new device's page, where its next step
    // (issuing a certificate) lives, and the toast names it for a family that has one.
    onSuccess: (created) => {
      form.reset();
      setSubmitError(null);
      onOpenChange(false);
      if (isStayingOnPage) {
        toast({ title: t("iot.devices.dialog.createSuccess") });
        onRegistered(created);
        return;
      }
      const hasCredentialsStep = familyHoldsCredentials(created.deviceType);
      toast({
        title: t("iot.devices.dialog.createSuccess"),
        description: hasCredentialsStep ? t("iot.devices.dialog.createSuccessNext") : undefined,
      });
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

  function showRefusal(error: unknown) {
    setSubmitError(describeApiError(error, t, locale));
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
      { onError: showRefusal },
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

        {reportedAddressPart !== undefined && (
          <p className="text-muted-foreground text-sm">
            {t("iot.devices.dialog.multispeqReported", { reported: reportedAddressPart })}
          </p>
        )}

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
                  <Select
                    onValueChange={field.onChange}
                    value={field.value}
                    disabled={isPending || isDeviceTypeFixed}
                  >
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
                  <FormLabel>{nameLabel}</FormLabel>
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

            {!isOrganizationFixed && (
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
            )}

            {submitError !== null && (
              <Alert variant="destructive">
                <AlertDescription>
                  {t("iot.devices.dialog.createError")}
                  {hasOwnSentence && <ApiErrorDetail error={submitError} />}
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
