"use client";

import { InlineEditableTitle } from "@/components/shared/inline-editable-title";
import { useUpdateIotDevice } from "@/hooks/iot/useUpdateIotDevice/useUpdateIotDevice";
import { useLocale } from "@/hooks/useLocale";
import { presentDevice, resolveDevicePrimaryLabel } from "@/util/device-presentation";
import { hasManagedFirmware } from "@/util/firmware-family";
import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { describeApiError } from "~/util/apiError";

import { allowsDeviceAction } from "@repo/api/domains/iot/device-actions";
import type { IotDeviceDetail } from "@repo/api/domains/iot/iot.schema";
import { useTranslation } from "@repo/i18n";
import { toast } from "@repo/ui/hooks/use-toast";

import { DeviceBenchReferenceBadge } from "./device-bench-reference-badge";
import { ConnectivityDot } from "./device-connectivity";
import { DeviceHeaderActions } from "./device-header-actions";
import { familyHoldsCredentials } from "./device-next-action";
import { IotDeviceDetailTabs } from "./iot-device-detail-tabs";
import { IotDeviceStatusBadge } from "./iot-device-status-badge";

interface IotDeviceLayoutContentProps {
  deviceId: string;
  device: IotDeviceDetail;
  children: React.ReactNode;
}

/** Shared heading and tab strip for all device routes. */
export function IotDeviceLayoutContent({
  deviceId,
  device,
  children,
}: IotDeviceLayoutContentProps) {
  const { t } = useTranslation("iot");
  const locale = useLocale();
  const { mutateAsync: updateDevice, isPending: isRenaming } = useUpdateIotDevice();

  // Prefer the registry name, then product name, then the localized fallback.
  const displayName = resolveDevicePrimaryLabel(
    presentDevice({ name: device.name, family: device.deviceType, id: device.serialNumber }),
    t,
  );

  const handleNameSave = async (name: string) => {
    await updateDevice(
      { deviceId, name },
      {
        onError: (error) => {
          toast({
            title: t("iot.devices.detail.renameError"),
            description: describeApiError(error, t, locale).text,
            variant: "destructive",
          });
        },
      },
    );
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex w-full min-w-0 flex-col gap-6">
        <Link
          href={`/${locale}/platform/devices`}
          className="text-muted-foreground hover:text-foreground inline-flex w-fit items-center gap-1 text-sm"
        >
          <ChevronLeft className="h-4 w-4" />
          {t("iot.devices.detail.back")}
        </Link>

        <div className="flex min-w-0 flex-wrap items-start gap-3 lg:flex-nowrap lg:items-center">
          <div className="flex min-w-0 flex-1 basis-full flex-col gap-2 xl:flex-row xl:items-center">
            <InlineEditableTitle
              name={displayName}
              hasAccess={allowsDeviceAction(device.capabilities, "rename")}
              onSave={handleNameSave}
              isPending={isRenaming}
              headingLevel={1}
            />
            <div
              data-slot="device-status-summary"
              className="flex w-full shrink-0 flex-wrap items-center gap-3 xl:w-auto"
            >
              <IotDeviceStatusBadge
                status={device.status}
                deviceType={device.deviceType}
                boundExperimentCount={device.boundExperimentCount}
              />
              <DeviceBenchReferenceBadge benchReferenceAt={device.benchReferenceAt} />
              <ConnectivityDot connectivity={device.connectivity} deviceType={device.deviceType} />
            </div>
          </div>
        </div>
      </div>

      <IotDeviceDetailTabs
        deviceId={deviceId}
        canShare={device.capabilities.canShare}
        canLeave={device.capabilities.canLeave}
        canManage={device.capabilities.canManage}
        isMobileFamily={device.deviceType === "mobile"}
        holdsCredentials={familyHoldsCredentials(device.deviceType)}
        hasManagedFirmware={hasManagedFirmware(device.deviceType)}
        actions={<DeviceHeaderActions device={device} />}
      >
        {children}
      </IotDeviceDetailTabs>
    </div>
  );
}
