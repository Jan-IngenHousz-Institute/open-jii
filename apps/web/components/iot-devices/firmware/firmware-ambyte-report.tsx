"use client";

import type { AmbyteUnitReport } from "@/hooks/iot/useBenchFlash/ambyte-unit-check";

import { useTranslation } from "@repo/i18n";

/** What the restarted Ambyte said about itself once it named this device's thing name. */
export function FirmwareAmbyteReport({ unit }: { unit: AmbyteUnitReport }) {
  const { t } = useTranslation("iot");
  const { schedule, clock } = unit;

  const source =
    schedule.source === null
      ? t("iot.devices.firmware.flash.ambyte.report.notReported")
      : t(`iot.devices.firmware.flash.ambyte.report.source.${schedule.source}`);
  const scheduleText =
    schedule.scriptVersion === null
      ? source
      : t("iot.devices.firmware.flash.ambyte.report.scheduleRelease", {
          source,
          version: schedule.scriptVersion,
        });

  function clockText() {
    switch (clock.outcome) {
      case "set":
        return t("iot.devices.firmware.flash.ambyte.report.clockSet", { utc: clock.utc });
      case "refused":
        return t("iot.devices.firmware.flash.ambyte.report.clockRefused");
      case "unknown":
        return t("iot.devices.firmware.flash.ambyte.report.clockUnknown");
      case "unreachable":
        return t("iot.devices.firmware.flash.ambyte.report.clockUnreachable");
    }
  }

  function renderEntry(label: string, value: string) {
    return (
      <div className="grid gap-1 sm:grid-cols-[8rem_minmax(0,1fr)]">
        <dt className="text-muted-foreground">{label}</dt>
        <dd>{value}</dd>
      </div>
    );
  }

  return (
    <section className="space-y-2 rounded-lg border p-3 text-sm">
      <h3 className="font-medium">{t("iot.devices.firmware.flash.ambyte.report.title")}</h3>
      <dl className="space-y-1.5">
        {renderEntry(
          t("iot.devices.firmware.flash.ambyte.report.firmware"),
          unit.firmware ?? t("iot.devices.firmware.flash.ambyte.report.notReported"),
        )}
        {renderEntry(t("iot.devices.firmware.flash.ambyte.report.schedule"), scheduleText)}
        {renderEntry(t("iot.devices.firmware.flash.ambyte.report.clock"), clockText())}
        {renderEntry(
          t("iot.devices.firmware.flash.ambyte.report.connection"),
          t("iot.devices.firmware.flash.ambyte.report.connectionNotChecked"),
        )}
      </dl>
      {clock.outcome === "refused" && clock.unitMessage !== undefined && (
        <figure className="space-y-1">
          <figcaption className="text-muted-foreground text-xs">
            {t("iot.devices.firmware.flashes.deviceMessage")}
          </figcaption>
          <pre className="bg-muted overflow-x-auto whitespace-pre-wrap rounded-md px-2 py-1 font-mono text-xs">
            {clock.unitMessage}
          </pre>
        </figure>
      )}
    </section>
  );
}
