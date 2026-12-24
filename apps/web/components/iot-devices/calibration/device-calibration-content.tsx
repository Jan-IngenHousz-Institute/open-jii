"use client";

import { TabBodyHeader } from "@/components/iot-devices/tab-body-header";
import { useActiveDeviceCalibration } from "@/hooks/iot/useActiveDeviceCalibration/useActiveDeviceCalibration";
import { useCalibrationDefinitions } from "@/hooks/iot/useCalibrationDefinitions/useCalibrationDefinitions";
import { useDeviceCalibrationRuns } from "@/hooks/iot/useDeviceCalibrationRuns/useDeviceCalibrationRuns";
import { useDeviceRecalibration } from "@/hooks/iot/useDeviceRecalibration/useDeviceRecalibration";
import { useIotDevice } from "@/hooks/iot/useIotDevice/useIotDevice";
import { useLocale } from "@/hooks/useLocale";
import { SlidersHorizontal } from "lucide-react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

import { zCalibrationFamily } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { allowsDeviceAction } from "@repo/api/domains/iot/device-actions";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";

import { ActiveCalibrationCard } from "./active-calibration-card";
import { CalibrationRunDetail } from "./run/calibration-run-detail";
import { CalibrationRunsList } from "./run/calibration-runs-list";
import type { CalibrationWriteSession } from "./wizard/calibration-wizard";
import { CalibrationWizard } from "./wizard/calibration-wizard";

export default function DeviceCalibrationContent() {
  const { t } = useTranslation("iot");
  const locale = useLocale();
  const params = useParams<{ deviceId: string }>();
  const deviceId = params.deviceId;
  const router = useRouter();

  const [isWizardOpen, setIsWizardOpen] = useState(false);
  // In the URL, so a link from elsewhere opens a run's Session record here.
  const selectedRunId = useSearchParams().get("run");
  // A calibration approved on record that never reached the hardware; the session it opens
  // measures nothing.
  const [writeSession, setWriteSession] = useState<CalibrationWriteSession | null>(null);

  const { data: device } = useIotDevice(deviceId);
  const family = zCalibrationFamily.safeParse(device?.deviceType);
  const calibrationFamily = family.success ? family.data : undefined;
  const isCalibrationFamily = calibrationFamily !== undefined;

  const active = useActiveDeviceCalibration(deviceId, { enabled: isCalibrationFamily });
  const recalibration = useDeviceRecalibration(deviceId, calibrationFamily, {
    enabled: isCalibrationFamily,
  });
  const runs = useDeviceCalibrationRuns(deviceId, { enabled: isCalibrationFamily });
  // A session names its procedure by id; the family's published list is where the names are.
  const definitions = useCalibrationDefinitions(calibrationFamily);
  const definitionNames = new Map(
    (definitions.data ?? []).map((definition) => [definition.id, definition.name]),
  );

  // A phone or an edge device has no coefficients to write; a direct visit leaves.
  const detailPath = `/${locale}/platform/devices/${deviceId}`;
  const calibrationPath = `${detailPath}/calibration`;
  const hasNoSurface = device !== undefined && !isCalibrationFamily;

  useEffect(() => {
    if (hasNoSurface) {
      router.replace(detailPath);
    }
  }, [hasNoSurface, detailPath, router]);

  if (device === undefined || calibrationFamily === undefined) {
    return null;
  }

  const mayCalibrate = allowsDeviceAction(device.capabilities, "calibrate");
  const mayApprove = allowsDeviceAction(device.capabilities, "approveCalibration");
  const mayReject = allowsDeviceAction(device.capabilities, "rejectCalibration");
  const mayWrite = allowsDeviceAction(device.capabilities, "writeCalibration");
  const serialNumber = device.serialNumber;
  const deviceName = device.name;

  function openRun(runId: string) {
    router.push(`${calibrationPath}?run=${runId}`);
  }

  function closeRun() {
    router.push(calibrationPath);
  }

  function openWizard() {
    setIsWizardOpen(true);
  }

  function closeWizard() {
    setIsWizardOpen(false);
    setWriteSession(null);
  }

  function startWriteSession(session: CalibrationWriteSession) {
    setWriteSession(session);
    setIsWizardOpen(true);
  }

  function renderWizard(family: NonNullable<typeof calibrationFamily>) {
    return (
      <CalibrationWizard
        deviceId={deviceId}
        family={family}
        serialNumber={serialNumber}
        deviceName={deviceName}
        writeSession={writeSession ?? undefined}
        onClose={closeWizard}
      />
    );
  }

  function renderRunDetail(runId: string) {
    return (
      <CalibrationRunDetail
        runId={runId}
        deviceId={deviceId}
        mayApprove={mayApprove}
        mayReject={mayReject}
        deviceName={deviceName}
        serialNumber={serialNumber}
        onBack={closeRun}
        onWriteToDevice={mayWrite ? startWriteSession : undefined}
      />
    );
  }

  function renderCalibrateAction() {
    return (
      <Button type="button" size="sm" onClick={openWizard}>
        <SlidersHorizontal className="mr-2 size-4" aria-hidden />
        {t("iot.calibration.cta.calibrate")}
      </Button>
    );
  }

  function renderEditAccessNeeded() {
    return (
      <p className="text-muted-foreground max-w-sm text-right text-xs">
        {t("iot.calibration.editAccessNeeded")}
      </p>
    );
  }

  function renderOverview() {
    return (
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_360px] xl:grid-cols-[minmax(0,1fr)_400px]">
        <div className="space-y-6">
          <CalibrationRunsList
            runs={runs.data}
            definitionNames={definitionNames}
            isLoading={runs.isLoading}
            isError={runs.isError}
            action={mayCalibrate ? renderCalibrateAction() : renderEditAccessNeeded()}
            onSelectRun={openRun}
          />
        </div>
        <div className="space-y-6 lg:sticky lg:top-20 lg:self-start">
          <ActiveCalibrationCard
            calibration={active.data}
            isLoading={active.isLoading}
            isError={active.isError}
            recalibration={recalibration}
            onCalibrate={mayCalibrate ? openWizard : undefined}
            onOpenRun={mayWrite ? openRun : undefined}
          />
        </div>
      </div>
    );
  }

  return (
    <div>
      <TabBodyHeader
        title={t("iot.calibration.title")}
        description={t("iot.calibration.description")}
      />
      {isWizardOpen
        ? renderWizard(calibrationFamily)
        : selectedRunId !== null
          ? renderRunDetail(selectedRunId)
          : renderOverview()}
    </div>
  );
}
