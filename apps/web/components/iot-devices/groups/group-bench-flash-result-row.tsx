"use client";

import { FirmwareFlashFailure } from "@/components/iot-devices/firmware/firmware-flash-failure";
import { StatusBadge } from "@/components/shared/status-badge";
import type { StatusTone } from "@/components/shared/status-badge";
import type { BenchFlashStage } from "@/hooks/iot/useBenchFlash/bench-flash";
import type { GroupFlashRow } from "@/hooks/iot/useGroupBenchFlash/group-bench-flash-run";
import { useLocale } from "@/hooks/useLocale";
import { describeReason } from "@/util/apiError";
import { Loader2 } from "lucide-react";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";

interface GroupBenchFlashResultRowProps {
  label: string;
  row: GroupFlashRow;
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
} as const satisfies Record<BenchFlashStage, string>;

type FailedRow = Extract<GroupFlashRow, { kind: "failed" }>;

/** One member's own outcome in a run, never the run's. */
export function GroupBenchFlashResultRow({
  label,
  row,
  onChooseAgain,
}: GroupBenchFlashResultRowProps) {
  const { t } = useTranslation("iot");
  const locale = useLocale();
  const needsPerson = row.kind === "running" && row.needsPerson;

  function stateLabel() {
    return needsPerson
      ? t("iot.groups.bench.flash.row.needsPerson")
      : t(`iot.groups.bench.flash.row.${row.kind}`);
  }

  function sentence(code: FailedRow["reason"]["code"], values: Record<string, unknown>) {
    return describeReason(code, values, t, locale) ?? code;
  }

  function renderFailure(failed: FailedRow) {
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
      />
    );
  }

  function renderDetail() {
    switch (row.kind) {
      case "waiting":
        return null;
      case "running":
        return needsPerson ? (
          <div className="space-y-2">
            <p className="text-sm">{t("iot.devices.firmware.flash.chooseAgain")}</p>
            <Button variant="outline" size="sm" onClick={onChooseAgain}>
              {t("iot.devices.firmware.flash.choosePort")}
            </Button>
          </div>
        ) : (
          <p role="status" className="text-muted-foreground flex items-center gap-2 text-xs">
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
            {t(`iot.devices.firmware.flash.stage.${STAGE_KEY[row.stage]}`)}
          </p>
        );
      case "succeeded":
        return (
          <p className="text-muted-foreground text-xs">
            {t("iot.groups.bench.flash.row.runs", { version: row.version })}
          </p>
        );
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
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-sm">{label}</span>
        <StatusBadge tone={needsPerson ? "stale" : ROW_TONE[row.kind]}>{stateLabel()}</StatusBadge>
      </div>
      {renderDetail()}
    </li>
  );
}
