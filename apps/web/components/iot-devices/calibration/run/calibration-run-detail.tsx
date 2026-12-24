"use client";

import { PanelCard } from "@/components/iot-devices/monitoring/panel-card";
import { personName } from "@/components/people/person-name";
import { ApiErrorDetail } from "@/components/shared/api-error-detail";
import { useApproveCalibrationRun } from "@/hooks/iot/useApproveCalibrationRun/useApproveCalibrationRun";
import { useCalibrationDefinition } from "@/hooks/iot/useCalibrationDefinition/useCalibrationDefinition";
import { useCalibrationRun } from "@/hooks/iot/useCalibrationRun/useCalibrationRun";
import { useDeviceCalibrations } from "@/hooks/iot/useDeviceCalibrations/useDeviceCalibrations";
import { useRejectCalibrationRun } from "@/hooks/iot/useRejectCalibrationRun/useRejectCalibrationRun";
import { useLocale } from "@/hooks/useLocale";
import { describeApiError, describeOutputSchemaChecks } from "@/util/apiError";
import { ChevronLeft, Loader2, SkipForward } from "lucide-react";
import type { ReactNode } from "react";

import type {
  RecordedBenchInstrumentList,
  SkippedSeriesList,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { zAmbitDeviceState } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { getOpenAPIError } from "@repo/api/shared/openapi-error";
import { useTranslation } from "@repo/i18n";
import { Alert, AlertDescription } from "@repo/ui/components/alert";
import { Button } from "@repo/ui/components/button";
import { EmptyState } from "@repo/ui/components/empty-state";
import { Skeleton } from "@repo/ui/components/skeleton";
import { toast } from "@repo/ui/hooks/use-toast";

import { CalibrationBlockCard } from "../result/calibration-block-card";
import { CalibrationSeriesTable } from "../result/calibration-series-table";
import type { CalibrationWriteSession } from "../wizard/calibration-wizard";
import { CalibrationAmbitSnapshot } from "./calibration-ambit-snapshot";
import { CalibrationRunExportButton } from "./calibration-run-export-button";
import { CalibrationRunInstruments } from "./calibration-run-instruments";
import { CalibrationRunSettings } from "./calibration-run-settings";
import { CalibrationRunStatusBadge } from "./calibration-run-status-badge";
import { CalibrationRunUnitName } from "./calibration-run-unit-name";
import { CalibrationTestRunBadge } from "./calibration-test-run-badge";
import { CalibrationWriteRecord } from "./calibration-write-record";

interface CalibrationRunDetailProps {
  runId: string;
  deviceId: string;
  mayApprove: boolean;
  mayReject: boolean;
  deviceName: string | null;
  serialNumber: string;
  onBack: () => void;
  /** Absent when the caller may not write to the device. */
  onWriteToDevice?: (session: CalibrationWriteSession) => void;
}

/** A device info record holds whatever the family reported about itself. */
function formatInfoValue(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return JSON.stringify(value);
}

/**
 * One finished bench session, read back from the record. A calibration is only
 * defensible if the readings, the fit and the write outcome survive the session that
 * produced them, so everything stored about a run is on this page. The decision is here
 * too: a run left computed when the tab closed is otherwise stuck for good.
 */
export function CalibrationRunDetail({
  runId,
  deviceId,
  mayApprove,
  mayReject,
  deviceName,
  serialNumber,
  onBack,
  onWriteToDevice,
}: CalibrationRunDetailProps) {
  const { t } = useTranslation("iot");
  const { t: tCommon } = useTranslation("common");
  const locale = useLocale();

  const { data: run, isLoading, isError } = useCalibrationRun(runId);
  const definition = useCalibrationDefinition(run?.definitionId ?? null);
  const calibrations = useDeviceCalibrations(deviceId);
  const approveRun = useApproveCalibrationRun();
  const rejectRun = useRejectCalibrationRun();

  const applied = calibrations.data?.find((calibration) => calibration.runId === runId);
  const blocks = Object.entries(run?.blocks ?? {});
  const payload = Object.entries(run?.payload ?? {});
  const preInfo = Object.entries(run?.preInfo ?? {});
  const postInfo = Object.entries(run?.postInfo ?? {});
  const hasInfo = preInfo.length > 0 || postInfo.length > 0;
  const settings = run?.params ?? {};
  const hasSettings = Object.keys(settings).length > 0;
  const skipped: SkippedSeriesList = run?.skippedSeries ?? [];
  const instruments: RecordedBenchInstrumentList = run?.instruments ?? [];
  const hasInstruments = instruments.length > 0;
  const isDeciding = approveRun.isPending || rejectRun.isPending;
  const isUndecided = run?.status === "computed";
  // A test run tried a draft; it can be rejected, but only a released calibration's run is approved.
  const isTestRun = run?.definitionVersionId === null;
  const isUnwritten = applied?.writtenToDeviceAt === null;
  // A write is checked against the calibration's procedure, so it waits until the viewer can read it.
  const canReadDefinition = definition.data !== undefined;
  const isSuperseded = applied !== undefined && applied.supersededAt !== null;
  const definitionStatus = getOpenAPIError(definition.error)?.status;
  const isCalibrationWithheld = definitionStatus === 403 || definitionStatus === 404;
  // Any other gap in these reads would put a false claim in the file: nothing written, no name.
  const isExportReady = calibrations.isSuccess && (definition.isSuccess || isCalibrationWithheld);

  async function approve() {
    try {
      await approveRun.mutateAsync({ runId });
    } catch (error) {
      // A refusal by the output schema names each check it failed; anything else says its reason.
      const checks = describeOutputSchemaChecks(error, t, locale);
      const isSchemaRefusal = checks.length > 0;
      const refusal = describeApiError(error, t, locale);
      toast({
        title: isSchemaRefusal ? refusal.text : t("iot.calibration.review.approveFailed"),
        description: isSchemaRefusal ? checks.join(" ") : <ApiErrorDetail error={refusal} />,
        variant: "destructive",
      });
    }
  }

  async function reject() {
    try {
      await rejectRun.mutateAsync({ runId });
    } catch {
      toast({ title: t("iot.calibration.review.rejectFailed"), variant: "destructive" });
    }
  }

  function writeToDevice() {
    if (applied === undefined || run === undefined) return;
    onWriteToDevice?.({
      calibration: applied,
      definitionId: run.definitionId,
      definitionVersion: run.definitionVersion,
    });
  }

  function renderFact([label, value]: [string, ReactNode]) {
    return (
      <div key={label} className="contents">
        <dt className="text-muted-foreground">{label}</dt>
        <dd>{value}</dd>
      </div>
    );
  }

  function renderBlock([name, block]: (typeof blocks)[number]) {
    return <CalibrationBlockCard key={name} name={name} block={block} previous={null} />;
  }

  function renderSeries([series, rows]: (typeof payload)[number]) {
    return <CalibrationSeriesTable key={series} series={series} rows={rows} />;
  }

  function renderSkipped(entry: SkippedSeriesList[number]) {
    return (
      <li key={entry.series} className="text-muted-foreground flex items-start gap-2 text-sm">
        <SkipForward className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>
          {t("iot.calibration.capture.skipped", { series: entry.series, reason: entry.reason })}
        </span>
      </li>
    );
  }

  function renderInfoEntry([key, value]: (typeof preInfo)[number]) {
    return (
      <div key={key} className="contents">
        <dt className="text-muted-foreground">{key}</dt>
        <dd className="truncate font-mono text-xs">{formatInfoValue(value)}</dd>
      </div>
    );
  }

  // An Ambit's record is its stored configuration, field by field; any other family's info
  // is listed as the device reported it.
  function renderInfoSection(title: string, info: unknown, entries: typeof preInfo) {
    const ambit = zAmbitDeviceState.safeParse(info);
    if (ambit.success) {
      return <CalibrationAmbitSnapshot title={title} state={ambit.data} />;
    }
    if (entries.length === 0) {
      return null;
    }
    return (
      <div className="space-y-1">
        <p className="text-muted-foreground text-xs font-medium uppercase tracking-wide">{title}</p>
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
          {entries.map(renderInfoEntry)}
        </dl>
      </div>
    );
  }

  function renderDecision() {
    const mayDecide = mayApprove || mayReject;
    if (!mayDecide) {
      return undefined;
    }

    return (
      <div className="flex flex-wrap items-center gap-2">
        {mayReject && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void reject()}
            disabled={isDeciding}
          >
            {rejectRun.isPending && <Loader2 className="mr-2 size-4 animate-spin" aria-hidden />}
            {t("iot.calibration.review.reject")}
          </Button>
        )}
        {mayApprove && renderApprove()}
      </div>
    );
  }

  // A run carries at most one invitation: decide it, or carry what was decided to the
  // hardware it never reached.
  function renderManageAction() {
    if (isUndecided) {
      return renderDecision();
    }
    if (isUnwritten && !isSuperseded && canReadDefinition && onWriteToDevice !== undefined) {
      return (
        <Button type="button" size="sm" onClick={writeToDevice}>
          {t("iot.calibration.run.writeToDevice")}
        </Button>
      );
    }
    return undefined;
  }

  function renderRecordAction(session: NonNullable<typeof run>) {
    const source = {
      run: session,
      device: { name: deviceName, serialNumber },
      calibrationName: definition.data?.name ?? null,
      applied,
    };

    return (
      <div className="flex flex-wrap gap-2">
        <CalibrationRunExportButton source={source} disabled={!isExportReady} />
        {renderManageAction()}
      </div>
    );
  }

  function renderApprove() {
    if (isTestRun) {
      return <p className="text-muted-foreground text-sm">{t("iot.calibration.review.testRun")}</p>;
    }
    return (
      <Button type="button" size="sm" onClick={() => void approve()} disabled={isDeciding}>
        {approveRun.isPending && <Loader2 className="mr-2 size-4 animate-spin" aria-hidden />}
        {t("iot.calibration.review.approve")}
      </Button>
    );
  }

  function definitionLabel(session: NonNullable<typeof run>): ReactNode {
    const name = definition.data?.name ?? t("iot.calibration.run.definitionUnknown");

    if (isTestRun) {
      return (
        <>
          {name}
          <CalibrationTestRunBadge className="ml-2" />
        </>
      );
    }
    return `${name} v${String(session.definitionVersion)}`;
  }

  function factsOf(session: NonNullable<typeof run>): [string, ReactNode][] {
    const facts: [string, ReactNode][] = [
      [t("iot.calibration.run.definition"), definitionLabel(session)],
      [t("iot.calibration.run.started"), new Date(session.createdAt).toLocaleString(locale)],
      [
        t("iot.calibration.run.source"),
        session.inputSource === "bench_wizard"
          ? t("iot.calibration.run.sourceWizard")
          : t("iot.calibration.run.sourceExternal"),
      ],
      [
        t("iot.calibration.run.requestedBy"),
        personName({ displayName: session.requestedByName }, tCommon),
      ],
    ];

    if (session.finishedAt !== null) {
      facts.push([
        t("iot.calibration.run.finished"),
        new Date(session.finishedAt).toLocaleString(locale),
      ]);
    }
    // A run still waiting for its review has no reviewer and no review time.
    if (session.reviewedAt !== null) {
      const isApproved = session.status === "approved";
      facts.push([
        isApproved ? t("iot.calibration.run.approved") : t("iot.calibration.run.rejected"),
        t("iot.calibration.run.reviewedBy", {
          date: new Date(session.reviewedAt).toLocaleString(locale),
          name: personName({ displayName: session.reviewedByName }, tCommon),
        }),
      ]);
    }
    if (session.firmwareVersion !== null) {
      facts.push([t("iot.calibration.run.firmware"), session.firmwareVersion]);
    }

    return facts;
  }

  function renderBody() {
    if (isLoading) {
      return <Skeleton className="h-64 w-full" />;
    }
    if (isError || run === undefined) {
      return <EmptyState variant="error" description={t("iot.calibration.loadError")} />;
    }

    return (
      <div className="space-y-6">
        <PanelCard title={t("iot.calibration.run.title")} action={renderRecordAction(run)}>
          <div className="space-y-4">
            <CalibrationRunStatusBadge status={run.status} />
            <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
              {factsOf(run).map(renderFact)}
            </dl>
          </div>
        </PanelCard>

        {hasSettings && <CalibrationRunSettings settings={settings} />}

        {run.errorMessage !== null && (
          <Alert variant="destructive">
            <AlertDescription className="font-mono text-xs">{run.errorMessage}</AlertDescription>
          </Alert>
        )}

        {blocks.length > 0 && (
          <div className="grid gap-4 md:grid-cols-2">{blocks.map(renderBlock)}</div>
        )}

        {applied !== undefined && <CalibrationWriteRecord applied={applied} />}

        {/* A series missing from the readings says nothing about whether that was the plan. */}
        {skipped.length > 0 && (
          <PanelCard title={t("iot.calibration.run.skippedTitle")}>
            <ul className="space-y-1.5">{skipped.map(renderSkipped)}</ul>
          </PanelCard>
        )}

        {hasInstruments && <CalibrationRunInstruments instruments={instruments} />}

        {run.unitName !== null && <CalibrationRunUnitName unitName={run.unitName} />}

        {hasInfo && (
          <PanelCard title={t("iot.calibration.run.deviceState")}>
            <div className="grid gap-4 sm:grid-cols-2">
              {renderInfoSection(t("iot.calibration.run.infoBefore"), run.preInfo, preInfo)}
              {renderInfoSection(t("iot.calibration.run.infoAfter"), run.postInfo, postInfo)}
            </div>
          </PanelCard>
        )}

        {payload.length > 0 && (
          <PanelCard title={t("iot.calibration.run.readings")}>
            <div className="space-y-4">{payload.map(renderSeries)}</div>
          </PanelCard>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <button
        type="button"
        onClick={onBack}
        className="text-muted-foreground hover:text-foreground inline-flex w-fit items-center gap-1 text-sm"
      >
        <ChevronLeft className="size-4" aria-hidden />
        {t("iot.calibration.run.back")}
      </button>
      {renderBody()}
    </div>
  );
}
