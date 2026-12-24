"use client";

import { useIsCalibrationEnabled } from "@/components/calibrations/calibration-flag-context";
import { OwningOrganizationField } from "@/components/organizations/owning-organization-field";
import { personName } from "@/components/people/person-name";
import { CollaboratorsAboutRow } from "@/components/sharing/collaborators-about-row";
import { useLocalDateFormat } from "@/hooks/useLocalDateFormat";
import { useLocale } from "@/hooks/useLocale";
import { presentDevice, resolveDeviceRoleLabels } from "@/util/device-presentation";
import { getSensorFamilyLabel } from "@/util/sensor-family";
import type { ReactNode } from "react";
import { useFeatureFlagEnabled } from "~/providers/posthog-context";

import { FEATURE_FLAGS } from "@repo/analytics";
import type { IotDeviceDetail } from "@repo/api/domains/iot/iot.schema";
import { useTranslation } from "@repo/i18n";
import { Card } from "@repo/ui/components/card";

import { VisibilityBadge } from "../visibility/visibility-badge";
import { useFormatLastSeen } from "./device-connectivity";
import { DeviceEquipmentLink } from "./device-equipment-link";

/**
 * The device's identity facts as the overview's sidebar, in the organization
 * About card's grammar: stacked label-over-value rows in one narrow column,
 * so the facts read as one thing while the hub cards keep the room.
 */
export function DeviceAboutCard({ device }: { device: IotDeviceDetail }) {
  const { t } = useTranslation("iot");
  const locale = useLocale();
  const format = useLocalDateFormat("en-US");
  const formatLastSeen = useFormatLastSeen();
  const isCalibrationEnabled = useIsCalibrationEnabled();
  const isTransferEnabled = useFeatureFlagEnabled(FEATURE_FLAGS.DEVICE_TRANSFER);

  // The server already withholds the capability from a phone's own device.
  const canTransfer = device.capabilities.canTransfer && isTransferEnabled === true;

  const present = presentDevice({
    name: device.name,
    family: device.deviceType,
    id: device.serialNumber,
  });
  const roleLabels = resolveDeviceRoleLabels(present, t);
  const benchReferenceSetBy =
    !isCalibrationEnabled || device.benchReferenceAt === null
      ? null
      : t("iot.devices.benchReference.setBy", {
          name: personName({ displayName: device.benchReferenceByName }, t),
          date: format.date(device.benchReferenceAt),
        });

  return (
    <Card padding="none" className="shadow-xs rounded-xl p-5">
      <h2 className="text-lg font-semibold tracking-tight">
        {t("iot.devices.detail.about.title")}
      </h2>

      <dl className="mt-4 space-y-3">
        <Row label={t("iot.devices.detail.meta.serial")}>
          <span className="break-all font-mono">{device.serialNumber}</span>
        </Row>
        <Row label={t("iot.devices.detail.meta.type")}>
          {getSensorFamilyLabel(device.deviceType)}
        </Row>
        {roleLabels.length > 0 && (
          <Row label={t("iot.devices.detail.meta.role")}>{roleLabels.join(" · ")}</Row>
        )}
        <Row label={t("iot.devices.detail.meta.registered")}>{format.date(device.createdAt)}</Row>
        <Row label={t("iot.devices.detail.meta.thingName")}>
          <span className="break-all font-mono">{device.thingName}</span>
        </Row>
        <Row label={t("iot.devices.detail.meta.visibility")}>
          <VisibilityBadge visibility={device.visibility} />
        </Row>
        <Row label={t("iot.devices.detail.meta.lastSeen")}>
          {formatLastSeen(device.connectivity)}
        </Row>
        {benchReferenceSetBy !== null && (
          <Row label={t("iot.devices.benchReference.label")}>{benchReferenceSetBy}</Row>
        )}
        <CollaboratorsAboutRow
          resourceType="device"
          resourceId={device.id}
          href={`/${locale}/platform/devices/${device.id}/collaborators`}
          enabled={device.capabilities.canShare}
        />
      </dl>
      <div className="mt-3">
        <OwningOrganizationField
          resourceType="device"
          resourceId={device.id}
          organizationId={device.organizationId}
          organizationName={device.organizationName}
          canTransfer={canTransfer}
        />
      </div>
      <div className="mt-4 empty:hidden">
        <DeviceEquipmentLink device={device} />
      </div>
    </Card>
  );
}

/** The organization About card's row: label prominent, value muted under it. */
function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <dt className="text-sm font-medium">{label}</dt>
      <dd className="text-muted-foreground min-w-0 text-sm">{children}</dd>
    </div>
  );
}
