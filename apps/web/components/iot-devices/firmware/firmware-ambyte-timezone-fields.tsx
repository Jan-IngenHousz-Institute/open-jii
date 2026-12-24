"use client";

import { useExperimentSiteZones } from "@/hooks/experiment/useExperimentSiteZones/useExperimentSiteZones";
import type {
  ExperimentSiteZones,
  SiteZone,
} from "@/hooks/experiment/useExperimentSiteZones/useExperimentSiteZones";
import { useCallback, useEffect } from "react";
import type { ChangeEvent } from "react";
import { useWatch } from "react-hook-form";
import type { UseFormReturn } from "react-hook-form";

import { AMBYTE_ZONES } from "@repo/api/domains/iot/ambyte-zone-table";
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

export function browserTimezone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** The zone the page can offer, or why it has none; the browser's stands in only without a site. */
type ZoneOffer =
  | { kind: "browser"; because: "noExperiment" | "noSite" | "unread"; timezone: string }
  | { kind: "site"; site: SiteZone; siteCount: number; timezone: string }
  | { kind: "reading"; timezone: "" }
  | { kind: "siteNeeded"; sites: SiteZone[]; timezone: "" }
  | { kind: "notInFirmware"; site: SiteZone; timezone: "" };

function offerOf(zones: ExperimentSiteZones, siteId: string): ZoneOffer {
  if (zones.kind === "reading") {
    return { kind: "reading", timezone: "" };
  }
  if (zones.kind !== "read") {
    return { kind: "browser", because: zones.kind, timezone: browserTimezone() };
  }

  const { sites } = zones;
  const first = sites.at(0);
  if (first === undefined) {
    return { kind: "browser", because: "noSite", timezone: browserTimezone() };
  }

  const isOneZone = sites.every((site) => site.timezone === first.timezone);
  const site = isOneZone ? first : sites.find((candidate) => candidate.id === siteId);
  if (site === undefined) {
    return { kind: "siteNeeded", sites, timezone: "" };
  }

  return AMBYTE_ZONES.has(site.timezone)
    ? { kind: "site", site, siteCount: isOneZone ? sites.length : 1, timezone: site.timezone }
    : { kind: "notInFirmware", site, timezone: "" };
}

interface FirmwareAmbyteTimezoneFieldsProps {
  form: UseFormReturn<AmbyteSettingsValues>;
}

/**
 * The time zone an Ambyte keeps its clock in: the picked experiment's site's, chosen by the
 * operator when its sites are in several, or the browser's, which the operator confirms. A zone
 * the operator typed stays until they pick a site or leave the field empty.
 */
export function FirmwareAmbyteTimezoneFields({ form }: FirmwareAmbyteTimezoneFieldsProps) {
  const { t } = useTranslation("iot");
  const { control, clearErrors, getValues, setValue } = form;
  const [experimentId, siteId, timezone, source] = useWatch({
    control,
    name: ["experimentId", "siteId", "timezone", "timezoneSource"],
  });

  const zones = useExperimentSiteZones(experimentId);
  const offer = offerOf(zones, siteId);
  const offeredSource = offer.kind === "site" ? "site" : "browser";

  const sites = zones.kind === "read" ? zones.sites : [];
  const hasSiteChoice = new Set(sites.map((site) => site.timezone)).size > 1;
  const pickedSite = sites.find((site) => site.id === siteId);

  const isTyped = source === "operator" && timezone.trim() !== "";
  const needsConfirmation = timezone !== "" && source !== "site";

  const takeOffer = useCallback(() => {
    setValue("timezone", offer.timezone);
    setValue("timezoneSource", offeredSource);
    setValue("timezoneConfirmed", false);
    clearErrors(["timezone", "timezoneConfirmed"]);
  }, [offer.timezone, offeredSource, clearErrors, setValue]);

  useEffect(() => {
    const isOperatorsOwn =
      getValues("timezoneSource") === "operator" && getValues("timezone").trim() !== "";
    if (!isOperatorsOwn) {
      takeOffer();
    }
  }, [experimentId, siteId, offer.kind, getValues, takeOffer]);

  function handlePickSite(id: string) {
    setValue("timezoneSource", "site");
    setValue("siteId", id);
  }

  // A confirmation is of the zone it was given for, and a typed zone is no site's, so the same
  // site can be picked again.
  function typeInto(onChange: (event: ChangeEvent<HTMLInputElement>) => void) {
    return (event: ChangeEvent<HTMLInputElement>) => {
      setValue("timezoneSource", "operator");
      setValue("timezoneConfirmed", false);
      setValue("siteId", "");
      onChange(event);
    };
  }

  // On leaving, not on the last deletion, which may be someone about to type another zone.
  function leave(onBlur: () => void) {
    return () => {
      onBlur();
      if (getValues("timezone").trim() === "") {
        takeOffer();
      }
    };
  }

  function offerHint() {
    switch (offer.kind) {
      case "browser":
        return t(`iot.devices.firmware.flash.ambyte.timezoneFrom.${offer.because}`);
      case "site":
        return offer.siteCount > 1
          ? t("iot.devices.firmware.flash.ambyte.timezoneFrom.sites", { total: offer.siteCount })
          : t("iot.devices.firmware.flash.ambyte.timezoneFrom.site", { site: offer.site.name });
      case "reading":
        return t("iot.devices.firmware.flash.ambyte.timezoneFrom.reading");
      case "siteNeeded":
        return t("iot.devices.firmware.flash.ambyte.timezoneFrom.siteNeeded");
      case "notInFirmware":
        return t("iot.devices.firmware.flash.ambyte.timezoneFrom.notInFirmware", {
          site: offer.site.name,
          timezone: offer.site.timezone,
        });
    }
  }

  function typedHint() {
    return offer.kind === "site"
      ? t("iot.devices.firmware.flash.ambyte.timezoneFrom.operatorOverSite", {
          site: offer.site.name,
          timezone: offer.timezone,
        })
      : t("iot.devices.firmware.flash.ambyte.timezoneFrom.operator");
  }

  function renderSite(site: SiteZone) {
    return (
      <SelectItem key={site.id} value={site.id}>
        {t("iot.devices.firmware.flash.ambyte.siteOption", {
          site: site.name,
          timezone: site.timezone,
        })}
      </SelectItem>
    );
  }

  return (
    <>
      {hasSiteChoice && (
        <FormField
          control={control}
          name="siteId"
          render={() => (
            <FormItem>
              <FormLabel>{t("iot.devices.firmware.flash.ambyte.site")}</FormLabel>
              <Select value={pickedSite?.id ?? ""} onValueChange={handlePickSite}>
                <FormControl>
                  <SelectTrigger
                    className="min-w-0"
                    aria-label={t("iot.devices.firmware.flash.ambyte.site")}
                  >
                    <SelectValue
                      placeholder={t("iot.devices.firmware.flash.ambyte.sitePlaceholder")}
                    />
                  </SelectTrigger>
                </FormControl>
                <SelectContent>{sites.map(renderSite)}</SelectContent>
              </Select>
            </FormItem>
          )}
        />
      )}

      <FormField
        control={control}
        name="timezone"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("iot.devices.firmware.flash.ambyte.timezone")}</FormLabel>
            <FormControl>
              <Input {...field} onChange={typeInto(field.onChange)} onBlur={leave(field.onBlur)} />
            </FormControl>
            <FormDescription aria-live="polite">
              {isTyped ? typedHint() : offerHint()}
            </FormDescription>
            <FormMessage />
          </FormItem>
        )}
      />

      {needsConfirmation && (
        <FormField
          control={control}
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
      )}
    </>
  );
}
