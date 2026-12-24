"use client";

import { ApiErrorDetail } from "@/components/shared/api-error-detail";
import { useAddIotDeviceGroupMembers } from "@/hooks/iot/useAddIotDeviceGroupMembers/useAddIotDeviceGroupMembers";
import { useUnitOnPort } from "@/hooks/iot/useUnitOnPort/useUnitOnPort";
import { useLocale } from "@/hooks/useLocale";
import { describeApiError } from "@/util/apiError";
import type { ApiErrorText } from "@/util/apiError";
import { resolveDeviceLabel } from "@/util/device-presentation";
import { Plus, UserPlus } from "lucide-react";
import { useState } from "react";

import type { IotDevice } from "@repo/api/domains/iot/iot.schema";
import { useTranslation } from "@repo/i18n";
import type { SensorFamily } from "@repo/iot";
import { Button } from "@repo/ui/components/button";

import { offersRegister, registerPrefill } from "../calibration/wizard/unit-on-port";
import { RegisterIotDeviceDialog } from "../register-iot-device-dialog";
import { UnitLookupFailed } from "../unit-lookup-failed";
import { UnitMayBeRegistered } from "../unit-may-be-registered";
import { GroupBenchPickDevice } from "./group-bench-pick-device";
import type { BenchCandidate } from "./group-bench-pick-device";

interface GroupBenchOutsideUnitProps {
  unitId: string;
  family: SensorFamily;
  serial: string;
  groupId: string;
  /** The group's organization, where a unit registered here lands. */
  organizationId: string | undefined;
  /** The member the unit now counts as, once it joined the group from this row. */
  onMatched: (unitId: string, deviceId: string) => void;
}

/**
 * A unit no member matches, held against every device the operator can see: one registered
 * outside the group is added to it, and one no visible device has is registered to it.
 */
export function GroupBenchOutsideUnit({
  unitId,
  family,
  serial,
  groupId,
  organizationId,
  onMatched,
}: GroupBenchOutsideUnitProps) {
  const { t } = useTranslation("iot");
  const locale = useLocale();
  const { unit: onPort, retry } = useUnitOnPort(serial, family);
  const addMembers = useAddIotDeviceGroupMembers({ errorToast: false });
  const [addError, setAddError] = useState<ApiErrorText | null>(null);
  const [isRegisterOpen, setIsRegisterOpen] = useState(false);
  const possibleDevices = onPort.kind === "unregistered" ? onPort.uncomparable : [];
  const prefill = registerPrefill(onPort);

  function addToGroup(deviceId: string) {
    setAddError(null);
    addMembers.mutate(
      { groupId, deviceIds: [deviceId] },
      {
        onSuccess: () => {
          onMatched(unitId, deviceId);
        },
        onError: (error) => {
          setAddError(describeApiError(error, t, locale));
        },
      },
    );
  }

  function addRegistered(device: IotDevice) {
    addToGroup(device.id);
  }

  function openRegister() {
    setIsRegisterOpen(true);
  }

  function candidateOf(device: IotDevice): BenchCandidate {
    return {
      id: device.id,
      label: resolveDeviceLabel(device, t),
      serialNumber: device.serialNumber,
    };
  }

  function renderUnregistered() {
    if (possibleDevices.length > 0) {
      return <UnitMayBeRegistered serial={serial} devices={possibleDevices} />;
    }

    return (
      <p className="text-sm">
        {onPort.kind === "partial"
          ? t("iot.groups.bench.unit.unregisteredPart", { reported: onPort.reported })
          : t("iot.groups.bench.unit.unregistered", { serial })}
      </p>
    );
  }

  function renderStanding() {
    if (onPort.kind === "failed") {
      return <UnitLookupFailed onRetry={retry} />;
    }

    if (onPort.kind === "registered") {
      const { device } = onPort;

      function handleAddToGroup() {
        addRegistered(device);
      }

      return (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm">
            {t("iot.groups.bench.unit.outsideGroup", { name: resolveDeviceLabel(device, t) })}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={addMembers.isPending}
            onClick={handleAddToGroup}
          >
            <UserPlus className="mr-2 size-4" aria-hidden />
            {t("iot.groups.bench.unit.addToGroup")}
          </Button>
        </div>
      );
    }

    if (onPort.kind === "partial" && onPort.fits.length > 0) {
      return (
        <GroupBenchPickDevice
          unitId={unitId}
          reported={onPort.reported}
          candidates={onPort.fits.map(candidateOf)}
          actionLabel={t("iot.groups.bench.unit.addToGroup")}
          isPending={addMembers.isPending}
          onPick={addToGroup}
        />
      );
    }

    if (offersRegister(onPort)) {
      return (
        <div className="flex flex-wrap items-center gap-3">
          {renderUnregistered()}
          <Button type="button" variant="outline" size="sm" onClick={openRegister}>
            <Plus className="mr-2 size-4" aria-hidden />
            {t("iot.groups.bench.unit.register")}
          </Button>
        </div>
      );
    }

    return <p className="text-muted-foreground text-sm">{t("iot.groups.bench.unit.checking")}</p>;
  }

  return (
    <div className="space-y-2">
      {renderStanding()}
      {addError !== null && (
        <p role="alert" className="text-destructive text-sm">
          {t("iot.groups.bench.unit.addFailed")}
          <ApiErrorDetail error={addError} />
        </p>
      )}
      {/* Keyed by what the form starts from: it takes its defaults when it mounts. */}
      <RegisterIotDeviceDialog
        key={`${prefill.serialNumber}|${prefill.reportedAddressPart ?? ""}`}
        open={isRegisterOpen}
        onOpenChange={setIsRegisterOpen}
        defaultSerialNumber={prefill.serialNumber}
        defaultDeviceType={family}
        reportedAddressPart={prefill.reportedAddressPart}
        organizationId={organizationId}
        onRegistered={addRegistered}
      />
    </div>
  );
}
