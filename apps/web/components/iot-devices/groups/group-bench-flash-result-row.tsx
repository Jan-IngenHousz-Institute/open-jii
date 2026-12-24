"use client";

import { FirmwareAmbyteReport } from "@/components/iot-devices/firmware/firmware-ambyte-report";
import { FirmwareFlashFailure } from "@/components/iot-devices/firmware/firmware-flash-failure";
import { StatusBadge } from "@/components/shared/status-badge";
import type { StatusTone } from "@/components/shared/status-badge";
import type {
  GroupFlashRow,
  GroupRunStage,
} from "@/hooks/iot/useGroupBenchFlash/group-bench-flash-run";
import { useLocale } from "@/hooks/useLocale";
import { describeReason } from "@/util/apiError";
import { Loader2 } from "lucide-react";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";

interface GroupBenchFlashResultRowProps {
  label: string;
  row: GroupFlashRow;
  /** The record says the member's latest credentials write has not reached its unit. */
  isNotOnUnit: boolean;
  onChooseAgain: () => void;
}

const ROW_TONE: Record<GroupFlashRow["kind"], StatusTone> = {
  waiting: "archived",
  running: "published",
  succeeded: "active",
  skipped: "stale",
  failed: "destructive",
};

// Writing has no image name here, since a row carries no progress.
const STAGE_KEY = {
  downloading: "downloading",
  connecting: "connecting",
  writing: "writingRelease",
  verifying: "verifying",
  restarting: "restarting",
  joining: "joining",
} as const satisfies Record<Exclude<GroupRunStage, "issuing">, string>;

type FailedRow = Extract<GroupFlashRow, { kind: "failed" }>;

type RunningRow = Extract<GroupFlashRow, { kind: "running" }>;

/** One member's own outcome in a run, never the run's. */
export function GroupBenchFlashResultRow({
  label,
  row,
  isNotOnUnit,
  onChooseAgain,
}: GroupBenchFlashResultRowProps) {
  const { t } = useTranslation("iot");
  const locale = useLocale();
  const personNeed = row.kind === "running" ? row.needsPerson : null;
  const needsPerson = personNeed !== null;

  function stateLabel() {
    return needsPerson
      ? t("iot.groups.bench.flash.row.needsPerson")
      : t(`iot.groups.bench.flash.row.${row.kind}`);
  }

  function sentence(code: FailedRow["reason"]["code"], values: Record<string, unknown>) {
    return describeReason(code, values, t, locale) ?? code;
  }

  function stageText(running: RunningRow) {
    return running.stage === "issuing"
      ? t("iot.devices.firmware.flash.ambyte.issuing")
      : t(`iot.devices.firmware.flash.stage.${STAGE_KEY[running.stage]}`);
  }

  function renderStopped(failed: FailedRow) {
    if (failed.step === undefined) {
      return (
        <p className="text-destructive text-sm">
          {sentence(failed.reason.code, failed.reason.values)}
        </p>
      );
    }

    return (
      <FirmwareFlashFailure
        failure={{
          step: failed.step,
          code: failed.reason.code,
          values: failed.reason.values,
          deviceMessage: failed.deviceMessage,
        }}
        isUnrecorded={failed.isUnrecorded}
      />
    );
  }

  function renderFailure(failed: FailedRow) {
    const { certificate } = failed;
    return (
      <>
        {renderStopped(failed)}
        {certificate !== undefined && (
          <p className="text-sm">
            {t(`iot.devices.firmware.flash.ambyte.certificate.${certificate}`)}
          </p>
        )}
        {isNotOnUnit && certificate === undefined && (
          <p className="text-muted-foreground text-xs">
            {t("iot.groups.bench.credentials.notOnUnitNext")}
          </p>
        )}
      </>
    );
  }

  function renderSucceeded(succeeded: Extract<GroupFlashRow, { kind: "succeeded" }>) {
    return (
      <>
        <p className="text-muted-foreground text-xs">
          {t("iot.groups.bench.flash.row.runs", { version: succeeded.version })}
        </p>
        {succeeded.unit !== undefined && <FirmwareAmbyteReport unit={succeeded.unit} />}
      </>
    );
  }

  function renderRunning(running: RunningRow) {
    switch (running.needsPerson) {
      case "choosePort":
        return (
          <div className="space-y-2">
            <p className="text-sm">{t("iot.devices.firmware.flash.chooseAgain")}</p>
            <Button variant="outline" size="sm" onClick={onChooseAgain}>
              {t("iot.devices.firmware.flash.choosePort")}
            </Button>
          </div>
        );
      case "replug":
        return <p className="text-sm">{t("iot.devices.firmware.flash.stillSilent")}</p>;
      case null:
        return (
          <p role="status" className="text-muted-foreground flex items-center gap-2 text-xs">
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
            {stageText(running)}
          </p>
        );
    }
  }

  function renderDetail() {
    switch (row.kind) {
      case "waiting":
        return null;
      case "running":
        return renderRunning(row);
      case "succeeded":
        return renderSucceeded(row);
      case "skipped":
        return (
          <p className="text-muted-foreground text-xs">
            {sentence(row.reason.code, row.reason.values)}
          </p>
        );
      case "failed":
        return renderFailure(row);
    }
  }

  return (
    <li className="space-y-1.5 py-2">
      <div className="flex items-center gap-2 max-sm:flex-wrap max-sm:gap-y-1.5">
        <span className="min-w-0 flex-1 shrink break-words text-sm max-sm:basis-full sm:truncate">
          {label}
        </span>
        <StatusBadge tone={needsPerson ? "stale" : ROW_TONE[row.kind]}>{stateLabel()}</StatusBadge>
      </div>
      {renderDetail()}
    </li>
  );
}
