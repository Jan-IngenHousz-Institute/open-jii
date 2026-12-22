"use client";

import { orpc } from "@/lib/orpc";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Zap } from "lucide-react";
import { useMemo } from "react";
import { useFieldArray, useForm } from "react-hook-form";
import type { FieldArrayWithId } from "react-hook-form";
import { z } from "zod";
import { listQueries } from "~/hooks/resource-list-queries";

import type { Experiment } from "@repo/api/domains/experiment/experiment.schema";
import { zWifiNetwork } from "@repo/api/domains/iot/iot.schema";
import { listItems } from "@repo/api/shared/listing";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { Checkbox } from "@repo/ui/components/checkbox";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";

type Translate = ReturnType<typeof useTranslation>["t"];

/** The firmware's settings hold one network so far; the image takes up to three. */
const AMBYTE_NETWORK_CAPACITY = 1;

// The contract's network rules, with sentences the form can show.
function ambyteSettingsFormSchema(t: Translate) {
  return z.object({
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
    timezone: z
      .string()
      .trim()
      .min(1, t("iot.devices.firmware.flash.ambyte.timezoneInvalid"))
      .max(47, t("iot.devices.firmware.flash.ambyte.timezoneInvalid")),
    timezoneConfirmed: z.boolean().refine((confirmed) => confirmed, {
      message: t("iot.devices.firmware.flash.ambyte.timezoneUnconfirmed"),
    }),
  });
}

export type AmbyteSettingsValues = z.infer<ReturnType<typeof ambyteSettingsFormSchema>>;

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
    defaultValues: {
      experimentId: "",
      networks: [{ ssid: "", password: "" }],
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      timezoneConfirmed: false,
    },
  });
  const { fields } = useFieldArray({ control: form.control, name: "networks" });
  const experimentsRead = useQuery(
    listQueries(orpc).experiments.listExperiments.queryOptions({ input: { scope: "related" } }),
  );

  const experiments = listItems(experimentsRead.data);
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

  function renderExperiment(experiment: Experiment) {
    return (
      <SelectItem key={experiment.id} value={experiment.id}>
        {experiment.name}
      </SelectItem>
    );
  }

  function renderNetwork(
    network: FieldArrayWithId<AmbyteSettingsValues, "networks">,
    index: number,
  ) {
    return (
      <div key={network.id} className="grid gap-3 sm:grid-cols-2">
        <FormField
          control={form.control}
          name={`networks.${index}.ssid`}
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t("iot.devices.firmware.flash.ambyte.ssid")}</FormLabel>
              <FormControl>
                <Input {...field} autoComplete="off" />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name={`networks.${index}.password`}
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t("iot.devices.firmware.flash.ambyte.password")}</FormLabel>
              <FormControl>
                <Input {...field} type="password" autoComplete="off" />
              </FormControl>
              <FormDescription>
                {t("iot.devices.firmware.flash.ambyte.passwordHint")}
              </FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
      </div>
    );
  }

  return (
    <Form {...form}>
      <form className="space-y-4" onSubmit={writeWithRelease}>
        <FormField
          control={form.control}
          name="experimentId"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t("iot.devices.firmware.flash.ambyte.experiment")}</FormLabel>
              <Select value={field.value} onValueChange={field.onChange}>
                <FormControl>
                  <SelectTrigger aria-label={t("iot.devices.firmware.flash.ambyte.experiment")}>
                    <SelectValue
                      placeholder={t("iot.devices.firmware.flash.ambyte.experimentPlaceholder")}
                    />
                  </SelectTrigger>
                </FormControl>
                <SelectContent>{experiments.map(renderExperiment)}</SelectContent>
              </Select>
              {experimentsRead.isError && (
                <p className="text-destructive text-sm">
                  {t("iot.devices.firmware.flash.ambyte.experimentsLoadError")}
                </p>
              )}
              <FormMessage />
            </FormItem>
          )}
        />

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">
            {t("iot.devices.firmware.flash.ambyte.network")}
          </legend>
          <p className="text-muted-foreground text-xs">
            {t("iot.devices.firmware.flash.ambyte.networkHint")}
          </p>
          {fields.map(renderNetwork)}
        </fieldset>

        <FormField
          control={form.control}
          name="timezone"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t("iot.devices.firmware.flash.ambyte.timezone")}</FormLabel>
              <FormControl>
                <Input {...field} />
              </FormControl>
              <FormDescription>
                {t("iot.devices.firmware.flash.ambyte.timezoneHint")}
              </FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="timezoneConfirmed"
          render={({ field }) => (
            <FormItem>
              <div className="flex items-center gap-2">
                <FormControl>
                  <Checkbox
                    checked={field.value}
                    onCheckedChange={field.onChange}
                    onBlur={field.onBlur}
                    ref={field.ref}
                  />
                </FormControl>
                <FormLabel className="font-normal">
                  {t("iot.devices.firmware.flash.ambyte.timezoneConfirm")}
                </FormLabel>
              </div>
              <FormMessage />
            </FormItem>
          )}
        />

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
