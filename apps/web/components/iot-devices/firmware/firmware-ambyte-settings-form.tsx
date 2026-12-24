"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2, Zap } from "lucide-react";
import { useMemo } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { AMBYTE_ZONES } from "@repo/api/domains/iot/ambyte-zone-table";
import { zWifiNetwork } from "@repo/api/domains/iot/iot.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { Form } from "@repo/ui/components/form";

import { FirmwareAmbyteSettingsFields } from "./firmware-ambyte-settings-fields";
import { browserTimezone } from "./firmware-ambyte-timezone-fields";

type Translate = ReturnType<typeof useTranslation>["t"];

/** The firmware's settings hold one network so far; the image takes up to three. */
const AMBYTE_NETWORK_CAPACITY = 1;

/** Where the time zone in the field comes from. Only a site's own needs no confirmation. */
const zTimezoneSource = z.enum(["browser", "site", "operator"]);

// The contract's network rules, with sentences the form can show.
export function ambyteSettingsFormSchema(t: Translate) {
  return z
    .object({
      experimentId: z.string().min(1, t("iot.devices.firmware.flash.ambyte.experimentRequired")),
      networks: z
        .array(
          z.object({
            ssid: z.string().refine((ssid) => zWifiNetwork.shape.ssid.safeParse(ssid).success, {
              message: t("iot.devices.firmware.flash.ambyte.ssidInvalid"),
            }),
            password: z
              .string()
              .refine((password) => zWifiNetwork.shape.password.safeParse(password).success, {
                message: t("iot.devices.firmware.flash.ambyte.passwordInvalid"),
              }),
          }),
        )
        .min(1)
        .max(AMBYTE_NETWORK_CAPACITY),
      siteId: z.string(),
      timezone: z
        .string()
        .trim()
        .min(1, t("iot.devices.firmware.flash.ambyte.timezoneInvalid"))
        .refine((timezone) => AMBYTE_ZONES.has(timezone), {
          message: t("iot.devices.firmware.flash.ambyte.timezoneUnknown"),
        }),
      timezoneSource: zTimezoneSource,
      timezoneConfirmed: z.boolean(),
    })
    .refine(
      ({ timezone, timezoneSource, timezoneConfirmed }) =>
        timezone === "" || timezoneSource === "site" || timezoneConfirmed,
      {
        path: ["timezoneConfirmed"],
        message: t("iot.devices.firmware.flash.ambyte.timezoneUnconfirmed"),
      },
    );
}

export type AmbyteSettingsValues = z.infer<ReturnType<typeof ambyteSettingsFormSchema>>;

/** Empty fields, with the browser's time zone until the picked experiment's site names one. */
export function ambyteSettingsDefaults(): AmbyteSettingsValues {
  return {
    experimentId: "",
    networks: [{ ssid: "", password: "" }],
    siteId: "",
    timezone: browserTimezone(),
    timezoneSource: "browser",
    timezoneConfirmed: false,
  };
}

/** A release written with the settings image, or the settings image alone over the running one. */
export type AmbyteWriteMode = "release" | "settings";

interface FirmwareAmbyteSettingsFormProps {
  /** The release a flash would write, null when none may be flashed. */
  releaseVersion: string | null;
  /** The firmware the unit named, null when it named none. */
  runningVersion: string | null;
  isIssuing: boolean;
  onWrite: (values: AmbyteSettingsValues, mode: AmbyteWriteMode) => void;
}

/**
 * What an Ambyte's settings image needs before anything is issued: the experiment it measures
 * for, the Wi-Fi network it joins, and the time zone it keeps its clock in.
 */
export function FirmwareAmbyteSettingsForm({
  releaseVersion,
  runningVersion,
  isIssuing,
  onWrite,
}: FirmwareAmbyteSettingsFormProps) {
  const { t } = useTranslation("iot");
  const formSchema = useMemo(() => ambyteSettingsFormSchema(t), [t]);
  const form = useForm<AmbyteSettingsValues>({
    resolver: zodResolver(formSchema),
    defaultValues: ambyteSettingsDefaults(),
  });

  const canFlashRelease = releaseVersion !== null && !isIssuing;
  const canWriteSettingsOnly = runningVersion !== null && !isIssuing;

  const settingsOnlyHint =
    runningVersion === null
      ? t("iot.devices.firmware.flash.ambyte.writeSettingsNeedsVersion")
      : t("iot.devices.firmware.flash.ambyte.writeSettingsOnlyHint", { version: runningVersion });

  const writeWithRelease = form.handleSubmit((values) => onWrite(values, "release"));
  const writeSettingsOnly = form.handleSubmit((values) => onWrite(values, "settings"));

  function handleWriteWithRelease() {
    void writeWithRelease();
  }

  function handleWriteSettingsOnly() {
    void writeSettingsOnly();
  }

  return (
    <Form {...form}>
      <form className="space-y-4" onSubmit={writeWithRelease}>
        <FirmwareAmbyteSettingsFields form={form} />

        <p className="text-muted-foreground text-xs">{settingsOnlyHint}</p>

        <div className="flex flex-wrap gap-2">
          {releaseVersion !== null && (
            <Button type="button" onClick={handleWriteWithRelease} disabled={!canFlashRelease}>
              <Zap className="mr-2 size-4" aria-hidden />
              {t("iot.devices.firmware.flash.ambyte.flashWithSettings", {
                version: releaseVersion,
              })}
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            onClick={handleWriteSettingsOnly}
            disabled={!canWriteSettingsOnly}
          >
            {t("iot.devices.firmware.flash.ambyte.writeSettingsOnly")}
          </Button>
        </div>

        {isIssuing && (
          <p role="status" className="text-muted-foreground flex items-center gap-2 text-sm">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            {t("iot.devices.firmware.flash.ambyte.issuing")}
          </p>
        )}
      </form>
    </Form>
  );
}
