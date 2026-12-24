"use client";

import { orpc } from "@/lib/orpc";
import { useQuery } from "@tanstack/react-query";
import { useFieldArray } from "react-hook-form";
import type { FieldArrayWithId, UseFormReturn } from "react-hook-form";
import { listQueries } from "~/hooks/resource-list-queries";

import type { Experiment } from "@repo/api/domains/experiment/experiment.schema";
import { listItems } from "@repo/api/shared/listing";
import { useTranslation } from "@repo/i18n";
import { Checkbox } from "@repo/ui/components/checkbox";
import {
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

import type { AmbyteSettingsValues } from "./firmware-ambyte-settings-form";

interface FirmwareAmbyteSettingsFieldsProps {
  form: UseFormReturn<AmbyteSettingsValues>;
}

/** The experiment, the Wi-Fi network and the confirmed time zone an Ambyte's settings image needs. */
export function FirmwareAmbyteSettingsFields({ form }: FirmwareAmbyteSettingsFieldsProps) {
  const { t } = useTranslation("iot");
  const { fields } = useFieldArray({ control: form.control, name: "networks" });
  const experimentsRead = useQuery(
    listQueries(orpc).experiments.listExperiments.queryOptions({ input: { scope: "related" } }),
  );

  const experiments = listItems(experimentsRead.data);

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
      <div key={network.id} className="grid items-start gap-3 sm:grid-cols-2">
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
    <>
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
            <FormDescription>{t("iot.devices.firmware.flash.ambyte.timezoneHint")}</FormDescription>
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
    </>
  );
}
