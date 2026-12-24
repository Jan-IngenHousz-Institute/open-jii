"use client";

import type { BenchFlashFailure } from "@/hooks/iot/useBenchFlash/bench-flash";
import type { BenchFlashState, ReadyUnit } from "@/hooks/iot/useBenchFlash/useBenchFlash";
import { useLocale } from "@/hooks/useLocale";
import { describeReason } from "@/util/apiError";
import { getSensorFamilyLabel } from "@/util/sensor-family";
import { CheckCircle2, Loader2 } from "lucide-react";

import { useTranslation } from "@repo/i18n";
import type { FlashProgress } from "@repo/iot";
import { Button } from "@repo/ui/components/button";
import { Progress } from "@repo/ui/components/progress";

import { FirmwareAmbyteReport } from "./firmware-ambyte-report";
import { FirmwareFlashFailure } from "./firmware-flash-failure";

interface FirmwareFlashStatusProps {
  state: BenchFlashState;
  onChooseAgain: () => void;
}

type RunningState = Extract<BenchFlashState, { kind: "running" }>;
type DoneState = Extract<BenchFlashState, { kind: "done" }>;
type OtherFamilyState = Extract<BenchFlashState, { kind: "otherFamily" }>;
type PortUnreadState = Extract<BenchFlashState, { kind: "portUnread" }>;
type OtherUnitState = Extract<BenchFlashState, { kind: "otherUnit" }>;
type ReadingState = Extract<BenchFlashState, { kind: "readingUnit" }>;

export function FirmwareFlashStatus({ state, onChooseAgain }: FirmwareFlashStatusProps) {
  const { t } = useTranslation("iot");
  const locale = useLocale();

  function renderStep(text: string) {
    return (
      <p role="status" className="text-muted-foreground flex items-center gap-2 text-sm">
        <Loader2 className="size-4 animate-spin" aria-hidden />
        {text}
      </p>
    );
  }

  function renderWriting(progress: FlashProgress | undefined) {
    if (progress === undefined) {
      return renderStep(t("iot.devices.firmware.flash.stage.writingRelease"));
    }

    const percent =
      progress.total === 0 ? 0 : Math.round((progress.written / progress.total) * 100);

    return (
      <div className="space-y-2">
        {renderStep(t("iot.devices.firmware.flash.stage.writing", { image: progress.image }))}
        <Progress value={percent} aria-label={progress.image} />
      </div>
    );
  }

  function renderPortLost(text: string) {
    return (
      <div className="space-y-2">
        {renderStep(text)}
        <p className="text-sm">{t("iot.devices.firmware.flash.chooseAgain")}</p>
        <Button variant="outline" size="sm" onClick={onChooseAgain}>
          {t("iot.devices.firmware.flash.choosePort")}
        </Button>
      </div>
    );
  }

  function renderSilent(text: string) {
    return (
      <div className="space-y-2">
        {renderStep(text)}
        <p className="text-sm">{t("iot.devices.firmware.flash.stillSilent")}</p>
      </div>
    );
  }

  function renderReading(reading: ReadingState) {
    const text = t("iot.devices.firmware.flash.stage.readingUnit");
    const isPortLost = reading.route === "choose-again";

    return isPortLost ? renderPortLost(text) : renderStep(text);
  }

  function renderRunning(running: RunningState) {
    if (running.stage === "writing") {
      return renderWriting(running.progress);
    }

    const text = t(`iot.devices.firmware.flash.stage.${running.stage}`);
    const route = running.stage === "restarting" ? running.route : undefined;

    switch (route) {
      case "choose-again":
        return renderPortLost(text);
      case "silent":
        return renderSilent(text);
      default:
        return renderStep(text);
    }
  }

  function doneText(done: DoneState) {
    if (done.unit === undefined) {
      return t("iot.devices.firmware.flash.done", { version: done.version });
    }
    return done.written === "settings"
      ? t("iot.devices.firmware.flash.ambyte.settingsDone", { version: done.version })
      : t("iot.devices.firmware.flash.ambyte.done", { version: done.version });
  }

  function renderFailure(failure: BenchFlashFailure, isUnrecorded = false) {
    return (
      <div role="alert">
        <FirmwareFlashFailure failure={failure} isUnrecorded={isUnrecorded} />
      </div>
    );
  }

  function renderCheck({ check }: ReadyUnit) {
    if (check === undefined) {
      return null;
    }
    switch (check.kind) {
      case "checking":
        return renderStep(t("iot.devices.firmware.flash.stage.downloading"));
      case "confirming":
        return renderStep(t("iot.devices.firmware.flash.stage.confirmingUnit"));
      case "refused":
        return renderFailure(check.failure);
    }
  }

  function renderOtherUnit({ values }: OtherUnitState) {
    return (
      <div role="alert" className="space-y-1 text-sm">
        <p className="text-destructive">{describeReason("UNIT_MISMATCH", values, t, locale)}</p>
        <p>{t("iot.devices.firmware.flash.otherUnitNext")}</p>
      </div>
    );
  }

  function renderOtherFamily({ named, registered }: OtherFamilyState) {
    return (
      <div role="alert" className="space-y-1 text-sm">
        <p className="text-destructive">
          {t("iot.devices.firmware.flash.otherFamily", {
            named: getSensorFamilyLabel(named),
            registered: getSensorFamilyLabel(registered),
          })}
        </p>
        <p>{t("iot.devices.firmware.flash.otherUnitNext")}</p>
      </div>
    );
  }

  function renderPortUnread({ reason }: PortUnreadState) {
    return (
      <p role="alert" className="text-destructive text-sm">
        {reason === "portLost"
          ? t("iot.devices.firmware.flash.portLost")
          : t(`iot.groups.bench.unit.failed.${reason}`)}
      </p>
    );
  }

  function renderDone(done: DoneState) {
    return (
      <div className="space-y-3">
        <p role="status" className="flex items-center gap-2 text-sm">
          <CheckCircle2 className="text-status-active-foreground size-4" aria-hidden />
          {doneText(done)}
        </p>
        {done.unit !== undefined && <FirmwareAmbyteReport unit={done.unit} />}
      </div>
    );
  }

  switch (state.kind) {
    case "idle":
      return null;
    case "ready":
      return renderCheck(state);
    case "otherUnit":
      return renderOtherUnit(state);
    case "otherFamily":
      return renderOtherFamily(state);
    case "portUnread":
      return renderPortUnread(state);
    case "portFlashing":
      return (
        <p role="alert" className="text-destructive text-sm">
          {t("iot.devices.firmware.flash.portFlashing")}
        </p>
      );
    case "choosingPort":
      return renderStep(t("iot.devices.firmware.flash.stage.choosingPort"));
    case "readingUnit":
      return renderReading(state);
    case "running":
      return renderRunning(state);
    case "done":
      return renderDone(state);
    case "failed":
      return renderFailure(state.failure, state.isUnrecorded);
    case "notStarted":
      return (
        <p role="alert" className="text-destructive text-sm">
          {state.withSettings
            ? t("iot.devices.firmware.flash.ambyte.recordRefused")
            : t("iot.devices.firmware.flash.recordRefused")}
        </p>
      );
    case "unrecorded":
      return (
        <p role="alert" className="text-destructive text-sm">
          {t("iot.devices.firmware.flash.unrecorded")}
        </p>
      );
  }
}
